import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import {
  ClientSession,
  Connection,
  Model,
  QueryFilter,
  Types,
  isValidObjectId,
} from 'mongoose';

import {
  MAX_REFERENCE_ATTEMPTS,
  generateBookingReference,
  isDuplicateReferenceError,
  ticketNumber,
} from '../../common/booking/booking-reference';
import { withTransaction } from '../../common/database/with-transaction';
import {
  BookingStatus,
  CabinClass,
  PaymentStatus,
} from '../../common/enums/shared.enums';
import {
  COMPLETION_SWEEP_CRON,
  FLIGHT_HOLD_MINUTES,
  HOLD_SWEEP_CRON,
} from '../../config/business.constants';
import type {
  FlightForBooking,
  FlightResponse,
  FlightScheduleChangeNotification,
  FlightScheduleUpdate,
} from '../flights/flights.service';
import { FlightsService } from '../flights/flights.service';
import { FlightStatus } from '../flights/flights.enums';
import {
  LocalFlightTime,
  toLocalFlightTime,
} from '../flights/utils/flight-time.util';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import type { Paginated } from '../../common/dto/pagination-query.dto';
import type { BaggagePolicy } from '../../common/schemas/baggage-policy.schema';
import type { CancellationPolicy } from '../../common/schemas/cancellation-policy.schema';
import type {
  ConfirmOutcome,
  FlightPoliciesView,
  PayableBooking,
  PaymentBookingHandler,
} from '../payments/payment-booking-handler';
import { BookingType, RefundReason } from '../payments/payments.enums';
import { PaymentsService } from '../payments/payments.service';
import { RefundsService } from '../payments/refunds.service';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { UsersService } from '../users/users.service';
import type { RefundView } from '../payments/refunds.service';
import { canTransition } from './booking-lifecycle';
import { flightTime, toChangeView, toSegmentViews } from './booking-views';
import type { FlightChangeView } from './booking-views';
import { FlightChangeHolds } from './flight-change-holds.service';
import {
  PassengerCountsValue,
  PriceValue,
  RefundValue,
  ageOn,
  bookingRefund,
  countPassengers,
  passengerTypeForAge,
  priceBooking,
  seatsNeeded,
} from './booking-rules';
import { FlightBookingRequestDto } from './dto/flight-booking-request.dto';
import { buildETicketContent, renderETicketPdf } from './e-ticket-pdf';
import {
  FlightBookingGroup,
  FlightCancelledBy,
  PassengerType,
  TripDirection,
  TripType,
} from './flight-bookings.enums';
import { FlightBooking } from './schemas/flight-booking.schema';
import { FlightSeatAssignment } from './schemas/flight-seat-assignment.schema';

const MS_PER_MINUTE = 60_000;
// The latest time zone is UTC+14: no one anywhere was born on a later date than this.
const LATEST_ZONE_OFFSET_MS = 14 * 60 * MS_PER_MINUTE;

// ---------- Views ----------

export interface BookingFlightTime extends LocalFlightTime {
  utc: Date;
}

// FLT-21: "a booking summary (flight, passengers, baggage, total)".
export interface BookingSummary {
  tripType: TripType;
  segments: {
    direction: TripDirection;
    flight: {
      id: string;
      flightNumber: string;
      airline: { id: string; name: string; code: string };
      originAirportId: string;
      destinationAirportId: string;
      // GEN-06: each time in its airport's local time zone.
      departure: BookingFlightTime;
      arrival: BookingFlightTime;
    };
    cabin: { id: string; cabinClass: CabinClass };
  }[];
  passengers: {
    fullName: string;
    passengerType: PassengerType;
    dateOfBirth: string;
    documentNumber: string;
    extraBags: {
      direction: TripDirection;
      count: number;
      weightKgPerBag: number;
    }[];
  }[];
  passengerCounts: PassengerCountsValue;
  price: PriceValue;
}

// FLT-06: the cancelled flight, and how many of its bookings were cancelled (Confirmed, refunded
// in full) or expired (Pending Payment, holds released) by this request.
export interface FlightCancellationResult {
  flight: FlightResponse;
  cancelledBookings: number;
  expiredBookings: number;
}

// FLT-22: the Pending Payment booking. FLT-23: once Confirmed, also what the confirmation page
// shows: the reference, when it was confirmed, and each passenger's ticket number.
export interface BookingView extends Omit<BookingSummary, 'passengers'> {
  id: string;
  status: BookingStatus;
  holdExpiresAt: Date | null;
  bookingReference: string | null;
  confirmedAt: Date | null;
  paymentStatus: PaymentStatus | null;
  passengers: (BookingSummary['passengers'][number] & {
    ticketNumber: string | null;
  })[];
  // FLT-25 "open full details": why and when a cancelled booking was cancelled, and what is
  // owed back (FLT-06: 100%); all null otherwise.
  cancelledAt: Date | null;
  cancelledBy: FlightCancelledBy | null;
  cancellationReason: string | null;
  refundDueMinor: number | null;
  createdAt: Date;
  // PAY-03: the booking's refund and its status (Pending, Refunded, Failed), or null: the latest
  // one when there are several.
  refund: RefundView | null;
  // PAY-03 / FLT-27: every refund of the booking, newest first (a changed booking can have a
  // lower fare's, and a cancellation's split over the payments that paid for it).
  refunds: RefundView[];
  // FLT-27: the change of a flight waiting for its fare difference to be paid, or null.
  pendingChange: FlightChangeView | null;
}

// FLT-25: one row of the user's booking list: "reference, flight, date, passengers, cabin and
// status" (the flights carry the dates, local to each airport, and the cabin). The full details,
// passports and dates of birth included, are GET /api/flight-bookings/:id.
export interface FlightBookingListItem {
  id: string;
  status: BookingStatus;
  bookingReference: string | null;
  tripType: TripType;
  segments: BookingSummary['segments'];
  passengers: { fullName: string; passengerType: PassengerType }[];
  passengerCounts: PassengerCountsValue;
  price: { currency: string; totalMinor: number };
  createdAt: Date;
  confirmedAt: Date | null;
  cancelledAt: Date | null;
}

// ---------- Errors ----------

const fieldError = (field: string, message: string) =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    details: { [field]: [message] },
  });

// An unknown flight and one whose airline is deactivated look the same (ACC-15: "A deactivated
// provider's listings are hidden from search and cannot be booked").
const flightNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Flight not found',
  });

const cabinNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Cabin not found on this flight',
  });

const bookingNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Booking not found',
  });

// FLT-30: "only Scheduled flights are searchable, editable or bookable".
const flightNotBookable = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'FLIGHT_NOT_BOOKABLE',
    message:
      'This flight can no longer be booked (it is not Scheduled or has departed)',
  });

const notEnoughSeats = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'INSUFFICIENT_INVENTORY',
    message: 'Not enough seats are available on this flight',
  });

// PAY-01: the 10-minute hold has ended, so the booking can no longer be paid.
const holdExpired = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'HOLD_EXPIRED',
    message: 'The hold on this booking has ended; please book again',
  });

// PAY-02: "Payment is blocked until accepted".
const policiesNotAccepted = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'POLICIES_NOT_ACCEPTED',
    message: "Accept the airline's policies before paying",
  });

// PAY-01: only a Pending Payment booking can be paid.
const notPendingPayment = (status: BookingStatus) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'INVALID_STATE_TRANSITION',
    message: `The booking is ${status.toLowerCase().replace('_', ' ')}, not pending payment`,
  });

// A booking whose transaction kept conflicting with parallel writes (e.g. many bookings on the
// same flight) until withTransaction's retry deadline: nothing was written; the user can retry.
const bookingBusy = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'CONFLICT',
    message:
      'The flight is busy right now; nothing was booked. Please try again.',
  });

// A WriteConflict, or anything MongoDB labels TransientTransactionError (the same check as
// withTransaction, which has already retried it until its deadline).
export const isTransientTransactionError = (error: unknown): boolean => {
  const candidate = error as {
    code?: number;
    hasErrorLabel?: (label: string) => boolean;
    errorLabels?: unknown;
  } | null;
  if (!candidate) return false;
  if (candidate.code === 112) return true; // WriteConflict
  if (typeof candidate.hasErrorLabel === 'function') {
    return candidate.hasErrorLabel('TransientTransactionError');
  }
  return (
    Array.isArray(candidate.errorLabels) &&
    candidate.errorLabels.includes('TransientTransactionError')
  );
};

// ---------- Filters shared with later steps ----------

// FLT-22 / PAY-01 / FLT-23: a booking a payment may still be taken for: Pending Payment and
// inside its 10-minute hold. Use it in every conditional write of those steps, so the hold is
// enforced exactly, even before the expiry sweep has run.
export const pendingAndUnexpired = (now: Date) => ({
  status: BookingStatus.PENDING_PAYMENT,
  holdExpiresAt: { $gt: now },
});

// FLT-22: a Pending Payment booking whose hold has passed: it must become Expired.
const pendingAndExpired = (now: Date) => ({
  status: BookingStatus.PENDING_PAYMENT,
  holdExpiresAt: { $lte: now },
});

// ---------- Stored shape ----------

// One booked flight, as stored (also a FLT-27 change's new flight).
export interface StoredSegment {
  direction: TripDirection;
  flightId: Types.ObjectId;
  cabinId: Types.ObjectId;
  cabinClass: CabinClass;
  flightSnapshot: {
    airlineId: Types.ObjectId;
    airlineName: string;
    airlineCode: string;
    flightNumber: string;
    originAirportId: string;
    originCode?: string;
    originTimeZone: string;
    destinationAirportId: string;
    destinationCode?: string;
    destinationTimeZone: string;
    departureUtc: Date;
    arrivalUtc: Date;
  };
  fareSnapshot?: {
    adultMinor: number;
    childMinor: number;
    infantMinor: number;
    currency: string;
  };
}

export interface StoredBooking {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  tripType: TripType;
  segments: StoredSegment[];
  passengers: (BookingSummary['passengers'][number] & {
    _id?: Types.ObjectId;
    ticketNumber?: string | null;
  })[];
  passengerCounts: PassengerCountsValue;
  priceSnapshot: PriceValue;
  status: BookingStatus;
  holdExpiresAt: Date | null;
  bookingReference?: string | null;
  confirmedAt?: Date | null;
  paymentStatus?: PaymentStatus | null;
  latestPaymentId?: Types.ObjectId | null;
  policySnapshots?: {
    airlineId: Types.ObjectId;
    airlineName: string;
    baggagePolicy?: BaggagePolicy | null;
    cancellationPolicy?: CancellationPolicy | null;
  }[];
  policyAcceptedAt?: Date | null;
  cancelledAt?: Date | null;
  cancelledBy?: FlightCancelledBy | null;
  cancellationReason?: string | null;
  refundDueMinor?: number | null;
  createdAt: Date;
}

// PAY-02 / FLT-09: a snapshotted cancellation policy as tiers in days before departure. No policy,
// or one without tiers, is non-refundable ("if no tier applies, the refund is 0%").
export const toCancellationView = (
  policy: CancellationPolicy | null | undefined,
): FlightPoliciesView['airlines'][number]['cancellation'] => {
  // flatFeeMinor is part of the refund (booking-rules: percent of paid, minus the fee), so the
  // traveler accepting the policy (PAY-02) must see it.
  const tiers = (policy?.tiers ?? []).map((tier) => ({
    daysBeforeDeparture: tier.minHoursBefore / 24,
    refundPercent: tier.refundPercent,
    flatFeeMinor: tier.flatFeeMinor ?? 0,
  }));
  return {
    refundable: (policy?.refundable ?? false) && tiers.length > 0,
    tiers,
  };
};

// The booking details. `refunds` newest first (PAY-03); `pendingChange` a FLT-27 change waiting
// for payment.
const toBookingView = (
  booking: StoredBooking,
  {
    refunds = [],
    pendingChange = null,
  }: { refunds?: RefundView[]; pendingChange?: FlightChangeView | null } = {},
): BookingView => ({
  refund: refunds[0] ?? null,
  refunds,
  pendingChange,
  id: booking._id.toString(),
  status: booking.status,
  holdExpiresAt: booking.holdExpiresAt ?? null,
  bookingReference: booking.bookingReference ?? null,
  confirmedAt: booking.confirmedAt ?? null,
  paymentStatus: booking.paymentStatus ?? null,
  cancelledAt: booking.cancelledAt ?? null,
  cancelledBy: booking.cancelledBy ?? null,
  cancellationReason: booking.cancellationReason ?? null,
  refundDueMinor: booking.refundDueMinor ?? null,
  createdAt: booking.createdAt,
  tripType: booking.tripType,
  segments: toSegmentViews(booking.segments),
  passengers: booking.passengers.map((passenger) => ({
    fullName: passenger.fullName,
    passengerType: passenger.passengerType,
    dateOfBirth: passenger.dateOfBirth,
    documentNumber: passenger.documentNumber,
    extraBags: passenger.extraBags.map((bags) => ({
      direction: bags.direction,
      count: bags.count,
      weightKgPerBag: bags.weightKgPerBag,
    })),
    ticketNumber: passenger.ticketNumber ?? null,
  })),
  passengerCounts: {
    adults: booking.passengerCounts.adults,
    children: booking.passengerCounts.children,
    infants: booking.passengerCounts.infants,
  },
  price: {
    currency: booking.priceSnapshot.currency,
    lines: booking.priceSnapshot.lines.map((line) => ({
      kind: line.kind,
      direction: line.direction,
      ...(line.passengerType && { passengerType: line.passengerType }),
      unitMinor: line.unitMinor,
      quantity: line.quantity,
      totalMinor: line.totalMinor,
    })),
    totalMinor: booking.priceSnapshot.totalMinor,
  },
});

const toListItem = (booking: StoredBooking): FlightBookingListItem => ({
  id: booking._id.toString(),
  status: booking.status,
  bookingReference: booking.bookingReference ?? null,
  tripType: booking.tripType,
  segments: toSegmentViews(booking.segments),
  passengers: booking.passengers.map((passenger) => ({
    fullName: passenger.fullName,
    passengerType: passenger.passengerType,
  })),
  passengerCounts: {
    adults: booking.passengerCounts.adults,
    children: booking.passengerCounts.children,
    infants: booking.passengerCounts.infants,
  },
  price: {
    currency: booking.priceSnapshot.currency,
    totalMinor: booking.priceSnapshot.totalMinor,
  },
  createdAt: booking.createdAt,
  confirmedAt: booking.confirmedAt ?? null,
  cancelledAt: booking.cancelledAt ?? null,
});

// FLT-25: which of the user's bookings are in a group, and their order. Only bookings that were
// booked are listed: Pending Payment (an unpaid hold) and Expired never are (as HTL-20). A flight
// is past once its departure time has passed (FLT-30), compared as UTC instants:
//   Upcoming: Confirmed with some flight still to depart (a round trip whose return is ahead is
//     still upcoming), soonest first departure first;
//   Past: Completed, or Confirmed with every flight departed (a flown booking stays Confirmed
//     until the GEN-11 completion sweep, after its last flight lands), latest last departure
//     first;
//   Cancelled: most recently cancelled first.
// A sort on the departure array uses its smallest value ascending and its largest descending,
// so it is the first departure for Upcoming and the last one for Past.
const DEPARTURES = 'segments.flightSnapshot.departureUtc';
export const flightGroupQuery = (
  group: FlightBookingGroup,
  now: Date,
): { filter: QueryFilter<FlightBooking>; sort: Record<string, 1 | -1> } => {
  switch (group) {
    case FlightBookingGroup.UPCOMING:
      return {
        filter: { status: BookingStatus.CONFIRMED, [DEPARTURES]: { $gt: now } },
        sort: { [DEPARTURES]: 1, _id: 1 },
      };
    case FlightBookingGroup.PAST:
      return {
        filter: {
          $or: [
            { status: BookingStatus.COMPLETED },
            {
              status: BookingStatus.CONFIRMED,
              [DEPARTURES]: { $not: { $gt: now } },
            },
          ],
        },
        sort: { [DEPARTURES]: -1, _id: -1 },
      };
    case FlightBookingGroup.CANCELLED:
      return {
        filter: { status: BookingStatus.CANCELLED },
        sort: { cancelledAt: -1, _id: -1 },
      };
  }
};

// ---------- FLT-26: cancellation quote ----------

// Why a booking can't be cancelled by its traveler.
export type CancellationBlock =
  'NOT_CONFIRMED' | 'DEPARTED' | 'FLIGHT_CANCELLED';

// FLT-26: "after viewing the refund amount computed from the airline's tiers (FLT-09)". What
// cancelling now would refund, with the policy it comes from (the outbound airline's, as
// snapshotted when the seats were held, FLT-12(a)), or why it can't be cancelled.
export interface CancellationQuote {
  bookingId: string;
  cancellable: boolean;
  reason: CancellationBlock | null;
  paidMinor: number;
  currency: string;
  refundMinor: number;
  refundPercent: number;
  flatFeeMinor: number;
  hoursBeforeDeparture: number;
  policy: {
    airlineId: string;
    airlineName: string;
    refundable: boolean;
    tiers: {
      daysBeforeDeparture: number;
      refundPercent: number;
      flatFeeMinor: number;
    }[];
  };
}

// The quote, for the GET preview and inside the cancel transaction. The outbound departure is
// the live flight's (a FLT-05 schedule change counts); the booking's own snapshot only if the
// flight can't be read. Blocks: not Confirmed (GEN-11), an airline-cancelled flight (FLT-06
// refunds that one in full), a departed outbound ("cancellation after departure is blocked").
export const quoteCancellation = (
  booking: StoredBooking,
  flights: Map<string, FlightForBooking>,
  now: Date,
): { quote: CancellationQuote; refund: RefundValue } => {
  const outbound =
    booking.segments.find((s) => s.direction === TripDirection.OUTBOUND) ??
    booking.segments[0];
  const departureUtc =
    flights.get(outbound.flightId.toString())?.departureUtc ??
    outbound.flightSnapshot.departureUtc;
  const refund = bookingRefund({
    segments: booking.segments.map((segment) =>
      segment === outbound
        ? {
            direction: segment.direction,
            flightSnapshot: { ...segment.flightSnapshot, departureUtc },
          }
        : segment,
    ),
    policySnapshots: booking.policySnapshots ?? [],
    paidMinor: booking.priceSnapshot.totalMinor,
    now,
  });

  const reason: CancellationBlock | null =
    booking.status !== BookingStatus.CONFIRMED
      ? 'NOT_CONFIRMED'
      : booking.segments.some(
            (segment) =>
              flights.get(segment.flightId.toString())?.status ===
              FlightStatus.CANCELLED,
          )
        ? 'FLIGHT_CANCELLED'
        : departureUtc.getTime() <= now.getTime()
          ? 'DEPARTED'
          : null;

  const snapshot = (booking.policySnapshots ?? []).find(
    (each) => each.airlineId.toString() === refund.policyAirlineId,
  );
  const policy = toCancellationView(snapshot?.cancellationPolicy);
  return {
    refund,
    quote: {
      bookingId: booking._id.toString(),
      cancellable: reason === null,
      reason,
      paidMinor: booking.priceSnapshot.totalMinor,
      currency: booking.priceSnapshot.currency,
      refundMinor: reason ? 0 : refund.refundMinor,
      refundPercent: reason ? 0 : refund.refundPercent,
      flatFeeMinor: reason ? 0 : refund.flatFeeMinor,
      hoursBeforeDeparture: Math.max(0, refund.hoursBefore),
      policy: {
        airlineId: refund.policyAirlineId,
        airlineName:
          snapshot?.airlineName ?? outbound.flightSnapshot.airlineName,
        refundable: policy.refundable,
        tiers: [...policy.tiers].sort(
          (a, b) => b.daysBeforeDeparture - a.daysBeforeDeparture,
        ),
      },
    },
  };
};

// FLT-26: the booking can't be cancelled by its traveler (see CancellationBlock).
const cancellationBlocked = (
  reason: CancellationBlock,
  status: BookingStatus,
) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    ...(reason === 'DEPARTED'
      ? {
          code: 'FLIGHT_DEPARTED',
          message:
            'The flight has departed: the booking can no longer be cancelled',
        }
      : reason === 'FLIGHT_CANCELLED'
        ? {
            code: 'FLIGHT_CANCELLED_BY_AIRLINE',
            message:
              'The airline cancelled a flight of this booking: it is cancelled and refunded in full automatically',
          }
        : {
            code: 'INVALID_STATE_TRANSITION',
            message: `Only a Confirmed booking can be cancelled; this one is ${status}`,
          }),
  });

// FLT-26: the refund now differs from the amount the user saw and confirmed (a tier boundary
// passed in between). Nothing was changed; the new quote is in details.
const refundChanged = (quote: CancellationQuote) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'REFUND_CHANGED',
    message:
      'The refund has changed since you viewed it; review the new amount and confirm again',
    details: { quote },
  });

// A validated request, priced against the flights as they are now.
interface PreparedBooking {
  tripType: TripType;
  segments: {
    direction: TripDirection;
    flight: FlightForBooking;
    cabin: FlightForBooking['cabins'][number];
  }[];
  passengers: BookingSummary['passengers'];
  counts: PassengerCountsValue;
  seats: number;
  price: PriceValue;
}

// FLT-19, FLT-21 and FLT-22: from the passenger details to the Pending Payment booking.
// FLT-22: "When a user proceeds to payment, the system shall atomically reserve the requested
// seats only if enough remain, creating a booking in Pending Payment status held for 10 minutes.
// If payment does not succeed within the hold, the booking becomes Expired and the seats are
// released. Concurrent requests shall never result in more seats booked than available."
@Injectable()
export class FlightCheckoutService
  implements OnModuleInit, PaymentBookingHandler
{
  private readonly logger = new Logger(FlightCheckoutService.name);

  constructor(
    @InjectModel(FlightBooking.name)
    private readonly bookingModel: Model<FlightBooking>,
    @InjectConnection() private readonly connection: Connection,
    private readonly flightsService: FlightsService,
    private readonly notificationsService: NotificationsService,
    private readonly paymentsService: PaymentsService,
    @InjectModel(FlightSeatAssignment.name)
    private readonly seatAssignmentModel: Model<FlightSeatAssignment>,
    private readonly refundsService: RefundsService,
    // ACC-12: registers the account-deactivation handler.
    private readonly usersService: UsersService,
    // FLT-27: a cancellation releases the booking's flight change waiting for payment, and its
    // refund also comes from the changes' payments.
    private readonly changeHolds: FlightChangeHolds,
    // FLT-23: the airports' names on the e-ticket.
    private readonly referenceDataService: ReferenceDataService,
  ) {}

  // PAY-01: payments reaches flight bookings through this handler; this module imports
  // PaymentsModule, never the other way round (ARCHITECTURE.md §5).
  onModuleInit(): void {
    this.paymentsService.registerBookingHandler(BookingType.FLIGHT, this);
    // ACC-12: users reaches flight bookings through this handler (this module imports users,
    // never the other way round).
    this.usersService.registerDeactivationHandler('flightBookings', {
      countUpcomingConfirmed: (userId, now, session) =>
        this.countUpcomingConfirmed(userId, now, session),
      expirePending: (userId, _now, session) =>
        this.expirePendingForUser(userId, session),
      afterExpired: (ids) => this.afterDeactivationExpired(ids),
    });
    // FLT-05 / GEN-01: flights reaches flight bookings through this notifier (this module
    // imports flights, never the other way round).
    this.flightsService.registerBookingNotifier({
      applyScheduleChange: (update, session) =>
        this.applyScheduleChange(update, session),
      notifyScheduleChange: async (change) => {
        await this.notifyScheduleChange(change);
      },
    });
  }

  // ---------- FLT-05 / GEN-01: a booked flight's schedule changed ----------

  // GEN-06: the details, the list (and its Upcoming / Past groups, FLT-25) and the e-ticket show
  // the times the booking copied from its flights, so a time change moves them too: on every
  // Pending Payment and Confirmed booking with a segment on the flight, and on every pending
  // FLT-27 change to it. Cancelled, expired and completed bookings keep the times they ended
  // with. Runs in the flight's own transaction (FlightsService.updateFlight).
  async applyScheduleChange(
    update: FlightScheduleUpdate,
    session: ClientSession,
  ): Promise<void> {
    const flightId = new Types.ObjectId(update.flightId);
    await this.bookingModel
      .updateMany(
        {
          'segments.flightId': flightId,
          status: {
            $in: [BookingStatus.PENDING_PAYMENT, BookingStatus.CONFIRMED],
          },
        },
        {
          $set: {
            'segments.$[moved].flightSnapshot.departureUtc':
              update.departureUtc,
            'segments.$[moved].flightSnapshot.arrivalUtc': update.arrivalUtc,
          },
        },
        { arrayFilters: [{ 'moved.flightId': flightId }], session },
      )
      .exec();
    await this.changeHolds.moveFlightTimes(update, session);
  }

  // "Any time change sends an in-app notification to passengers with Confirmed bookings":
  // one FLIGHT_SCHEDULE_CHANGED (also emailed, GEN-01b) per Confirmed booking with a segment on
  // the flight, with the previous and new times as each airport's clock shows them (GEN-06).
  // Pending, expired, cancelled and completed bookings are not told. A failing notification is
  // logged and does not stop the others. Returns how many bookings were told.
  async notifyScheduleChange(
    change: FlightScheduleChangeNotification,
  ): Promise<number> {
    const bookings = await this.bookingModel
      .find({
        'segments.flightId': new Types.ObjectId(change.flightId),
        status: BookingStatus.CONFIRMED,
      })
      .select({ userId: 1, bookingReference: 1 })
      .lean<
        {
          _id: Types.ObjectId;
          userId: Types.ObjectId;
          bookingReference?: string | null;
        }[]
      >()
      .exec();

    const local = (value: string) => value.replace('T', ' ');
    const departure = `departure ${local(change.previousDepartureLocal)} → ${local(change.newDepartureLocal)} (${change.originTimeZone})`;
    const arrival = `arrival ${local(change.previousArrivalLocal)} → ${local(change.newArrivalLocal)} (${change.destinationTimeZone})`;
    let told = 0;
    for (const booking of bookings) {
      try {
        await this.notificationsService.notify(booking.userId, {
          type: NotificationType.FLIGHT_SCHEDULE_CHANGED,
          title: `Flight ${change.flightNumber} schedule changed`,
          message: `The schedule of flight ${change.flightNumber} in your booking ${booking.bookingReference ?? ''} has changed: ${departure}, ${arrival}. Local times at each airport.`,
          payload: {
            bookingType: BookingType.FLIGHT,
            bookingId: booking._id.toString(),
            flightId: change.flightId,
          },
        });
        told += 1;
      } catch (error) {
        this.logger.error(
          `Flight ${change.flightId} schedule changed, but notifying booking ${booking._id.toString()} failed`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return told;
  }

  // ---------- PAY-01 (PaymentBookingHandler) ----------

  // The caller's own booking, payable now: PENDING_PAYMENT, inside its hold, and (PAY-02:
  // "Payment is blocked until accepted") its airline policies accepted. The amount is the
  // booking's price snapshot.
  async getPayable(
    bookingId: string,
    userId: string,
    now: Date,
  ): Promise<PayableBooking> {
    if (!isValidObjectId(bookingId)) throw bookingNotFound();
    const booking = await this.bookingModel
      .findOne({ _id: bookingId, userId: new Types.ObjectId(userId) })
      .lean<StoredBooking>()
      .exec();
    if (!booking) throw bookingNotFound();
    if (booking.status === BookingStatus.EXPIRED) throw holdExpired();
    if (booking.status !== BookingStatus.PENDING_PAYMENT) {
      throw notPendingPayment(booking.status);
    }
    if (!booking.holdExpiresAt || booking.holdExpiresAt <= now) {
      throw holdExpired();
    }
    if (!booking.policyAcceptedAt) throw policiesNotAccepted();
    return {
      amountMinor: booking.priceSnapshot.totalMinor,
      currency: booking.priceSnapshot.currency,
      holdExpiresAt: booking.holdExpiresAt,
      latestPaymentId: booking.latestPaymentId ?? null,
    };
  }

  // Compare-and-set on latestPaymentId, only while the booking is payable (SCHEMA.md §5.5).
  async claimPayment(
    bookingId: string,
    expectedLatestPaymentId: Types.ObjectId | null,
    newPaymentId: Types.ObjectId,
    now: Date,
  ): Promise<boolean> {
    const result = await this.bookingModel
      .updateOne(
        {
          _id: bookingId,
          ...pendingAndUnexpired(now),
          latestPaymentId: expectedLatestPaymentId,
        },
        {
          $set: {
            latestPaymentId: newPaymentId,
            paymentStatus: PaymentStatus.PENDING,
          },
        },
      )
      .exec();
    return result.modifiedCount === 1;
  }

  // Mirrors the latest payment's status on the booking.
  async syncPaymentStatus(
    bookingId: string,
    paymentId: Types.ObjectId,
    status: PaymentStatus,
  ): Promise<void> {
    await this.bookingModel
      .updateOne(
        { _id: bookingId, latestPaymentId: paymentId },
        { $set: { paymentStatus: status } },
      )
      .exec();
  }

  // PAY-02: "show the provider's policies (airline: cancellation and baggage policies)". The
  // caller's own booking (ACC-11); its hold is expired first if it has ended, so the status shown
  // is current. The policies are the ones snapshotted when the seats were held, so a later change
  // by the airline never alters what this booking is shown or accepts.
  async getPolicies(
    bookingId: string,
    userId: string,
  ): Promise<FlightPoliciesView> {
    if (!isValidObjectId(bookingId)) throw bookingNotFound();
    const owned = { _id: bookingId, userId: new Types.ObjectId(userId) };
    if (!(await this.bookingModel.exists(owned).exec())) {
      throw bookingNotFound();
    }
    await this.expireBooking(bookingId);
    const booking = await this.bookingModel
      .findOne(owned)
      .lean<StoredBooking>()
      .exec();
    if (!booking) throw bookingNotFound();

    const flights = await this.flightsService.findFlightsForBooking(
      booking.segments.map((segment) => segment.flightId.toString()),
    );
    return {
      bookingType: 'FLIGHT',
      bookingId: booking._id.toString(),
      status: booking.status,
      holdExpiresAt: booking.holdExpiresAt ?? null,
      accepted: booking.policyAcceptedAt != null,
      policyAcceptedAt: booking.policyAcceptedAt ?? null,
      airlines: (booking.policySnapshots ?? []).map((snapshot) => ({
        airlineId: snapshot.airlineId.toString(),
        airlineName: snapshot.airlineName,
        cancellation: toCancellationView(snapshot.cancellationPolicy),
        baggage: {
          extraBagPriceMinor:
            snapshot.baggagePolicy?.extraBag.priceMinor ?? null,
          maxExtraBagsPerPassenger:
            snapshot.baggagePolicy?.extraBag.maxExtraBagsPerPassenger ?? 0,
        },
      })),
      freeBaggage: booking.segments.map((segment) => {
        const cabin = flights
          .get(segment.flightId.toString())
          ?.cabins.find((each) => each.id === segment.cabinId.toString());
        return {
          direction: segment.direction,
          flightNumber: segment.flightSnapshot.flightNumber,
          cabinClass: segment.cabinClass,
          freeBagCount: cabin?.freeBagCount ?? null,
          maxWeightKgPerBag: cabin?.maxWeightKgPerBag ?? null,
        };
      }),
    };
  }

  // PAY-02: the acceptance checkbox, stored with its timestamp. One conditional update: only the
  // caller's own booking, only while it is Pending Payment inside its hold, only if not accepted
  // yet; accepting again keeps the first timestamp. The status never changes here: a booking is
  // confirmed only after Stripe verified its payment (FLT-23).
  async acceptPolicies(
    bookingId: string,
    userId: string,
    now: Date,
  ): Promise<FlightPoliciesView> {
    if (!isValidObjectId(bookingId)) throw bookingNotFound();
    const owned = { _id: bookingId, userId: new Types.ObjectId(userId) };
    if (!(await this.bookingModel.exists(owned).exec())) {
      throw bookingNotFound();
    }
    await this.expireBooking(bookingId, now);
    await this.bookingModel
      .updateOne(
        { ...owned, ...pendingAndUnexpired(now), policyAcceptedAt: null },
        { $set: { policyAcceptedAt: now } },
      )
      .exec();

    const after = await this.bookingModel
      .findOne(owned)
      .select({ status: 1, policyAcceptedAt: 1 })
      .lean<{ status: BookingStatus; policyAcceptedAt?: Date | null }>()
      .exec();
    if (!after) throw bookingNotFound();
    if (!after.policyAcceptedAt) {
      if (after.status === BookingStatus.PENDING_PAYMENT) throw holdExpired();
      if (after.status === BookingStatus.EXPIRED) throw holdExpired();
      throw notPendingPayment(after.status);
    }
    return this.getPolicies(bookingId, userId);
  }

  async getStatus(bookingId: string): Promise<{
    status: BookingStatus;
    bookingReference: string | null;
  } | null> {
    if (!isValidObjectId(bookingId)) return null;
    const booking = await this.bookingModel
      .findById(bookingId)
      .select({ status: 1, bookingReference: 1 })
      .lean<{ status: BookingStatus; bookingReference?: string | null }>()
      .exec();
    return booking
      ? {
          status: booking.status,
          bookingReference: booking.bookingReference ?? null,
        }
      : null;
  }

  // ---------- FLT-23: confirmation ----------

  // FLT-23: "After successful payment, the system shall set the flight booking to Confirmed,
  // convert the held seats into booked seats, generate a unique booking reference, show a
  // confirmation page, send an in-app notification with the booking details, and offer a
  // downloadable e-ticket (PDF)." Called by payments only after Stripe verified the payment.
  // One transaction: PENDING_PAYMENT -> CONFIRMED (GEN-11) with a new reference and one ticket
  // number per passenger, conditional on the booking still being Pending Payment with this
  // payment as its latest; then every segment's held seats become confirmed. Only a payment that
  // succeeded within the hold is confirmed. FLT-28 seat assignments are kept.
  async confirm(
    bookingId: string,
    paymentId: Types.ObjectId,
    succeededAt: Date,
  ): Promise<ConfirmOutcome> {
    if (
      !canTransition(BookingStatus.PENDING_PAYMENT, BookingStatus.CONFIRMED)
    ) {
      throw new Error('GEN-11 no longer allows PENDING_PAYMENT -> CONFIRMED');
    }
    if (!isValidObjectId(bookingId)) return 'NOT_CONFIRMABLE';

    for (let attempt = 1; ; attempt += 1) {
      try {
        const result = await withTransaction(
          this.connection,
          async (session) => {
            const booking = await this.bookingModel
              .findById(bookingId)
              .session(session)
              .lean<StoredBooking>()
              .exec();
            if (!booking) return { outcome: 'NOT_CONFIRMABLE' as const };
            const isLatest =
              booking.latestPaymentId?.equals(paymentId) ?? false;
            // This payment already confirmed it: also once it is cancelled (PAY-03), so a
            // re-sent success is never mistaken for a late one and refunded in full past
            // the cancellation tiers.
            if (
              isLatest &&
              (booking.confirmedAt != null ||
                booking.status === BookingStatus.CONFIRMED ||
                booking.status === BookingStatus.COMPLETED)
            ) {
              return { outcome: 'ALREADY_CONFIRMED' as const };
            }
            if (
              !isLatest ||
              booking.status !== BookingStatus.PENDING_PAYMENT ||
              !booking.holdExpiresAt ||
              succeededAt.getTime() > booking.holdExpiresAt.getTime()
            ) {
              return { outcome: 'NOT_CONFIRMABLE' as const };
            }

            const reference = generateBookingReference();
            const tickets = Object.fromEntries(
              booking.passengers.map((_, index) => [
                `passengers.${index}.ticketNumber`,
                ticketNumber(reference, index),
              ]),
            );
            const confirmed = await this.bookingModel
              .findOneAndUpdate(
                {
                  _id: booking._id,
                  status: BookingStatus.PENDING_PAYMENT,
                  latestPaymentId: paymentId,
                },
                {
                  $set: {
                    status: BookingStatus.CONFIRMED,
                    bookingReference: reference,
                    confirmedAt: new Date(),
                    paymentStatus: PaymentStatus.SUCCEEDED,
                    ...tickets,
                  },
                },
                { session, returnDocument: 'after' },
              )
              .lean<StoredBooking>()
              .exec();
            if (!confirmed) return { outcome: 'NOT_CONFIRMABLE' as const };

            const seats = seatsNeeded(confirmed.passengerCounts);
            for (const segment of confirmed.segments) {
              await this.flightsService.confirmSeats(
                segment.flightId.toString(),
                segment.cabinId.toString(),
                seats,
                session,
              );
            }
            return { outcome: 'CONFIRMED' as const, booking: confirmed };
          },
        );
        if (result.outcome === 'CONFIRMED') {
          await this.notifyConfirmed(result.booking);
        }
        return result.outcome;
      } catch (error) {
        if (
          isDuplicateReferenceError(error) &&
          attempt < MAX_REFERENCE_ATTEMPTS
        ) {
          continue;
        }
        throw error;
      }
    }
  }

  // FLT-23: "offer a downloadable e-ticket (PDF)". The owner's booking only (ACC-11: anyone
  // else's, unknown or malformed → 404), and only once it is CONFIRMED (otherwise 409). Built
  // from the booking's snapshots, the ticket numbers and the FLT-28 seats; never stored.
  async getETicket(
    userId: string,
    id: string,
  ): Promise<{ fileName: string; pdf: Buffer }> {
    if (!isValidObjectId(id)) throw bookingNotFound();
    const booking = await this.bookingModel
      .findOne({ _id: id, userId: new Types.ObjectId(userId) })
      .lean<StoredBooking>()
      .exec();
    if (!booking) throw bookingNotFound();
    // GEN-11: a Completed (flown) booking keeps its e-ticket as a record of the trip.
    if (
      (booking.status !== BookingStatus.CONFIRMED &&
        booking.status !== BookingStatus.COMPLETED) ||
      !booking.bookingReference ||
      !booking.confirmedAt
    ) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: 'INVALID_STATE_TRANSITION',
        message:
          'The e-ticket is available once the booking is confirmed, and stays available after the trip',
      });
    }

    const assignments = await this.seatAssignmentModel
      .find({ bookingId: booking._id })
      .select({ passengerId: 1, flightId: 1, seat: 1 })
      .lean<
        {
          passengerId: Types.ObjectId;
          flightId: Types.ObjectId;
          seat: string;
        }[]
      >()
      .exec();
    const directionOf = new Map(
      booking.segments.map((segment) => [
        segment.flightId.toString(),
        segment.direction,
      ]),
    );
    const airports = await this.referenceDataService.findAirportsByCodes(
      booking.segments.flatMap(({ flightSnapshot }) => [
        flightSnapshot.originAirportId,
        flightSnapshot.destinationAirportId,
      ]),
    );
    const reference = booking.bookingReference;
    const content = buildETicketContent({
      bookingReference: reference,
      confirmedAt: booking.confirmedAt,
      segments: booking.segments.map((segment) => {
        const snapshot = segment.flightSnapshot;
        return {
          direction: segment.direction,
          cabinClass: segment.cabinClass,
          airlineName: snapshot.airlineName,
          flightNumber: snapshot.flightNumber,
          originAirportId: snapshot.originAirportId,
          originAirportName: airports.get(snapshot.originAirportId)?.name,
          destinationAirportId: snapshot.destinationAirportId,
          destinationAirportName: airports.get(snapshot.destinationAirportId)
            ?.name,
          departure: toLocalFlightTime(
            snapshot.departureUtc,
            snapshot.originTimeZone,
          ),
          arrival: toLocalFlightTime(
            snapshot.arrivalUtc,
            snapshot.destinationTimeZone,
          ),
        };
      }),
      passengers: booking.passengers.map((passenger, index) => ({
        fullName: passenger.fullName,
        passengerType: passenger.passengerType,
        documentNumber: passenger.documentNumber,
        ticketNumber: passenger.ticketNumber ?? ticketNumber(reference, index),
        extraBags: passenger.extraBags,
        seats: Object.fromEntries(
          assignments
            .filter(
              (each) => passenger._id && each.passengerId.equals(passenger._id),
            )
            .map((each) => [
              directionOf.get(each.flightId.toString()),
              each.seat,
            ]),
        ),
      })),
      totalMinor: booking.priceSnapshot.totalMinor,
      currency: booking.priceSnapshot.currency,
    });
    return {
      fileName: `e-ticket-${reference}.pdf`,
      pdf: await renderETicketPdf(content),
    };
  }

  // FLT-23: "send an in-app notification with the booking details". After the commit; a failure
  // is logged and never undoes the confirmation.
  private async notifyConfirmed(booking: StoredBooking): Promise<void> {
    try {
      const flights = booking.segments
        .map((segment) => {
          const snapshot = segment.flightSnapshot;
          const departure = toLocalFlightTime(
            snapshot.departureUtc,
            snapshot.originTimeZone,
          );
          return `${snapshot.airlineCode} ${snapshot.flightNumber} ${snapshot.originAirportId}-${snapshot.destinationAirportId} on ${departure.local.replace('T', ' ')} (${departure.timeZone})`;
        })
        .join('; ');
      const passengers = booking.passengers.length;
      await this.notificationsService.notify(booking.userId, {
        type: NotificationType.BOOKING_CONFIRMED,
        title: `Flight booking confirmed: ${booking.bookingReference}`,
        message:
          `Your flight booking is confirmed. Booking reference ${booking.bookingReference}. ` +
          `${flights}. ${passengers} passenger${passengers === 1 ? '' : 's'}. ` +
          `Total paid: ${(booking.priceSnapshot.totalMinor / 100).toFixed(2)} ${booking.priceSnapshot.currency}. ` +
          'Your e-ticket is ready to download.',
        payload: {
          bookingType: BookingType.FLIGHT,
          bookingId: booking._id.toString(),
        },
      });
    } catch (error) {
      this.logger.error(
        `Flight booking ${booking._id.toString()} was confirmed, but its notification failed`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  // FLT-21: "a booking summary (flight, passengers, baggage, total) before payment". Validates
  // and prices the request against the flights as they are now; reserves and writes nothing.
  async summary(
    dto: FlightBookingRequestDto,
    now = new Date(),
  ): Promise<BookingSummary> {
    const prepared = await this.prepare(dto, now);
    for (const segment of prepared.segments) {
      if (segment.cabin.seatsAvailable < prepared.seats) throw notEnoughSeats();
    }
    return this.toSummary(prepared);
  }

  // FLT-22: "proceed to payment". One transaction: claim each airline as active (a write, so a
  // deactivation racing this conflicts with it, ACC-15), re-read and re-validate the flights,
  // reserve the seats of every segment with a conditional update (only if enough remain), then
  // create the Pending Payment booking. Anything failing aborts all of it: no partial booking.
  async book(
    userId: string,
    dto: FlightBookingRequestDto,
  ): Promise<BookingView> {
    let created: StoredBooking;
    try {
      created = await withTransaction(this.connection, async (session) => {
        const now = new Date();
        const prepared = await this.prepare(dto, now, session);

        const airlineIds = [
          ...new Set(
            prepared.segments.map((segment) => segment.flight.airline.id),
          ),
        ];
        for (const airlineId of airlineIds) {
          const active = await this.flightsService.claimActiveAirline(
            airlineId,
            session,
          );
          if (!active) throw flightNotFound();
        }

        for (const segment of prepared.segments) {
          await this.flightsService.reserveSeats(
            segment.flight.id,
            segment.cabin.id,
            prepared.seats,
            now,
            session,
          );
        }

        // "held for 10 minutes", but never past the first departure (FLT-30: a departed flight
        // is not bookable, so a hold must not outlive it).
        const holdExpiresAt = new Date(
          Math.min(
            now.getTime() + FLIGHT_HOLD_MINUTES * MS_PER_MINUTE,
            ...prepared.segments.map((segment) =>
              segment.flight.departureUtc.getTime(),
            ),
          ),
        );
        const [booking] = await this.bookingModel.create(
          [this.toBookingDocument(userId, prepared, holdExpiresAt)],
          { session },
        );
        return booking.toObject() as unknown as StoredBooking;
      });
    } catch (error) {
      if (isTransientTransactionError(error)) throw bookingBusy();
      throw error;
    }
    return toBookingView(created);
  }

  // The user's own booking (ACC-11: anyone else gets the same 404 as a missing one). A Pending
  // Payment booking whose hold has passed is expired first, so it is never shown as payable.
  async getForUser(userId: string, id: string): Promise<BookingView> {
    if (!isValidObjectId(id)) throw bookingNotFound();
    return this.getView({ _id: id, userId: new Types.ObjectId(userId) });
  }

  // ACC-11 / ACC-17: an admin may open any booking, read only (the same view its owner sees).
  // An unknown or malformed id is the same 404.
  async getForAdmin(id: string): Promise<BookingView> {
    if (!isValidObjectId(id)) throw bookingNotFound();
    return this.getView({ _id: id });
  }

  // The booking matching `filter` (its id, plus its owner unless an admin reads it). Matched
  // before anything else, so nobody else can trigger the expiry below; a Pending Payment booking
  // whose hold has passed is expired first (as the sweep would), so it is never shown as payable.
  private async getView(filter: {
    _id: string;
    userId?: Types.ObjectId;
  }): Promise<BookingView> {
    if (!(await this.bookingModel.exists(filter).exec()))
      throw bookingNotFound();

    await this.expireBooking(filter._id);
    // FLT-27: a change whose hold has passed is released first too, so it is never shown as
    // payable.
    await this.changeHolds.expireDue(new Date(), filter._id);
    const booking = await this.bookingModel
      .findOne(filter)
      .lean<StoredBooking>()
      .exec();
    if (!booking) throw bookingNotFound();
    const [refunds, pending] = await Promise.all([
      this.refundsService.listForBooking(BookingType.FLIGHT, booking._id),
      this.changeHolds.findPending(booking._id),
    ]);
    return toBookingView(booking, {
      refunds,
      pendingChange: pending ? toChangeView(pending) : null,
    });
  }

  // FLT-25: one group of the user's own bookings (see flightGroupQuery), one page at a time
  // (GEN-05). Read only: Pending Payment and Expired are never listed, so no hold needs expiring.
  async listForUser(
    userId: string,
    {
      group,
      page,
      limit,
    }: { group: FlightBookingGroup; page: number; limit: number },
    now = new Date(),
  ): Promise<Paginated<FlightBookingListItem>> {
    const { filter, sort } = flightGroupQuery(group, now);
    const query: QueryFilter<FlightBooking> = {
      userId: new Types.ObjectId(userId),
      ...filter,
    };
    const [rows, total] = await Promise.all([
      this.bookingModel
        .find(query)
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<StoredBooking[]>()
        .exec(),
      this.bookingModel.countDocuments(query).exec(),
    ]);
    return { items: rows.map(toListItem), page, limit, total };
  }

  // FLT-22: "If payment does not succeed within the hold, the booking becomes Expired and the
  // seats are released." One transaction: PENDING_PAYMENT -> EXPIRED, conditional on the booking
  // still being Pending Payment with its hold passed; only if that matched are its seats released,
  // so a booking is released at most once however many sweeps or reads race. The notification
  // and the PAY-01 hook run after the commit. Returns whether this call expired it.
  async expireBooking(id: string, now = new Date()): Promise<boolean> {
    if (!canTransition(BookingStatus.PENDING_PAYMENT, BookingStatus.EXPIRED)) {
      throw new Error('GEN-11 no longer allows PENDING_PAYMENT -> EXPIRED');
    }
    const expired = await withTransaction(this.connection, (session) =>
      this.expireInSession({ _id: id, ...pendingAndExpired(now) }, session),
    );
    if (!expired) return false;
    await this.afterExpiry(expired);
    return true;
  }

  // PENDING_PAYMENT -> EXPIRED for the booking matching `filter`, conditional on it still being
  // Pending Payment, and only then its seats released: a booking is released at most once.
  private async expireInSession(
    filter: QueryFilter<FlightBooking>,
    session: ClientSession,
  ): Promise<StoredBooking | null> {
    const booking = await this.bookingModel
      .findOneAndUpdate(
        { ...filter, status: BookingStatus.PENDING_PAYMENT },
        { $set: { status: BookingStatus.EXPIRED } },
        { session },
      )
      .lean<StoredBooking>()
      .exec();
    if (!booking) return null;
    await this.releaseSeats(booking, session);
    return booking;
  }

  // After an expiry commits: the BOOKING_EXPIRED notification and the PAY-01 hook (cancels the
  // PaymentIntent). Best effort; neither undoes the expiry.
  private async afterExpiry(expired: StoredBooking): Promise<void> {
    try {
      await this.notificationsService.notify(expired.userId, {
        type: NotificationType.BOOKING_EXPIRED,
        title: 'Booking expired',
        message:
          'Your flight booking was not paid within the hold time, so it has expired and its seats were released.',
        payload: {
          bookingType: BookingType.FLIGHT,
          bookingId: expired._id.toString(),
        },
      });
    } catch (error) {
      this.logger.error(
        `Flight booking ${expired._id.toString()} expired, but its notification failed`,
        error instanceof Error ? error.stack : String(error),
      );
    }
    try {
      await this.paymentsService.onBookingExpired(
        BookingType.FLIGHT,
        expired._id.toString(),
      );
    } catch (error) {
      this.logger.error(
        `Flight booking ${expired._id.toString()} expired, but the payment hook failed`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  // ---------- ACC-12: the traveler deactivates their account ----------

  // "Deactivation is blocked while the user has upcoming Confirmed bookings": the FLT-25
  // Upcoming group (Confirmed, a flight still to depart).
  countUpcomingConfirmed(
    userId: Types.ObjectId,
    now: Date,
    session: ClientSession,
  ): Promise<number> {
    return this.bookingModel
      .countDocuments({
        userId,
        ...flightGroupQuery(FlightBookingGroup.UPCOMING, now).filter,
      })
      .session(session)
      .exec();
  }

  // A payment still in progress is cancelled with the account: every Pending Payment booking
  // of the user expires (inside its hold or not) and its seats are released, in the
  // deactivation's transaction. A payment that still succeeds finds it Expired and is refunded
  // in full (NOT_CONFIRMABLE). Returns the ids it expired.
  async expirePendingForUser(
    userId: Types.ObjectId,
    session: ClientSession,
  ): Promise<string[]> {
    const pending = await this.bookingModel
      .find({ userId, status: BookingStatus.PENDING_PAYMENT })
      .select({ _id: 1 })
      .session(session)
      .lean<{ _id: Types.ObjectId }[]>()
      .exec();
    const expired: string[] = [];
    for (const { _id } of pending) {
      if (await this.expireInSession({ _id }, session)) {
        expired.push(_id.toString());
      }
    }
    return expired;
  }

  // After the deactivation commits: the usual post-expiry steps for each (the PaymentIntent is
  // cancelled).
  async afterDeactivationExpired(ids: string[]): Promise<void> {
    const bookings = await this.bookingModel
      .find({ _id: { $in: ids } })
      .lean<StoredBooking[]>()
      .exec();
    for (const booking of bookings) await this.afterExpiry(booking);
  }

  // FLT-22: expires every Pending Payment booking whose hold has passed, each in its own
  // transaction, so one failure does not stop the others. Returns how many it expired.
  async sweepExpiredBookings(now = new Date()): Promise<number> {
    const due = await this.bookingModel
      .find(pendingAndExpired(now))
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }[]>()
      .exec();
    let expired = 0;
    for (const { _id } of due) {
      try {
        if (await this.expireBooking(_id.toString(), now)) expired += 1;
      } catch (error) {
        this.logger.error(
          `Flight booking ${_id.toString()} could not be expired; it stays Pending Payment and is retried on the next sweep`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return expired;
  }

  // HOLD_SWEEP_CRON (every minute). Only scheduled when ScheduleModule is registered, which
  // AppModule skips in tests; tests call sweepExpiredBookings directly.
  @Cron(HOLD_SWEEP_CRON)
  async runScheduledSweep(): Promise<void> {
    // First, so a cancelled flight's pending bookings get the cancellation message, not the
    // hold-timeout one.
    await this.settleBookingsOfCancelledFlights();
    await this.sweepExpiredBookings();
  }

  // GEN-11: Confirmed -> Completed once the trip has taken place: every flight of the booking has
  // landed (for a round trip, the return). "Landed" is decided on each flight's **current**
  // arrival: FLT-05 can move a booked flight, and the booking's snapshot keeps the old times. A
  // booking completed on a stale (earlier) arrival could no longer be cancelled (FLT-26) nor be
  // refunded if the airline then cancels the flight (FLT-06). A flight the airline cancelled
  // never completes its bookings: FLT-06 cancels and refunds them. The snapshot arrivals are only
  // the cheap, indexed pre-filter, so a flight moved earlier completes at its snapshot time at the
  // latest (late, never early). The update stays conditional on the from-status, so a booking
  // cancelled meanwhile is never completed. Returns how many it completed.
  async completeFinishedBookings(now = new Date()): Promise<number> {
    if (!canTransition(BookingStatus.CONFIRMED, BookingStatus.COMPLETED)) {
      throw new Error('GEN-11 no longer allows CONFIRMED -> COMPLETED');
    }
    const candidates = await this.bookingModel
      .find({
        status: BookingStatus.CONFIRMED,
        'segments.flightSnapshot.arrivalUtc': { $lte: now },
        segments: {
          $not: {
            $elemMatch: { 'flightSnapshot.arrivalUtc': { $gt: now } },
          },
        },
      })
      .select({ 'segments.flightId': 1 })
      .lean<
        { _id: Types.ObjectId; segments: { flightId: Types.ObjectId }[] }[]
      >()
      .exec();
    if (candidates.length === 0) return 0;

    const flights = await this.flightsService.findFlightTimes(
      candidates.flatMap((booking) =>
        booking.segments.map((segment) => segment.flightId.toString()),
      ),
    );
    const ready = candidates
      .filter((booking) =>
        booking.segments.every((segment) => {
          const flight = flights.get(segment.flightId.toString());
          // A missing flight falls back to its snapshot arrival, which the pre-filter passed.
          return (
            !flight ||
            (flight.status !== FlightStatus.CANCELLED &&
              flight.arrivalUtc.getTime() <= now.getTime())
          );
        }),
      )
      .map((booking) => booking._id);
    if (ready.length === 0) return 0;

    const result = await this.bookingModel
      .updateMany(
        { _id: { $in: ready }, status: BookingStatus.CONFIRMED },
        { $set: { status: BookingStatus.COMPLETED, completedAt: now } },
      )
      .exec();
    return result.modifiedCount;
  }

  // COMPLETION_SWEEP_CRON (every 15 minutes). Only scheduled when ScheduleModule is registered,
  // which AppModule skips in tests; tests call completeFinishedBookings directly.
  @Cron(COMPLETION_SWEEP_CRON)
  async runCompletionSweep(): Promise<void> {
    try {
      await this.completeFinishedBookings();
    } catch (error) {
      this.logger.error(
        'Flight bookings could not be completed; they stay Confirmed and are retried on the next sweep',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  // ---------- FLT-06: the airline cancels a flight ----------

  // FLT-06: "The flight becomes Cancelled and is hidden from search; all its Confirmed bookings
  // become Cancelled with a 100% refund (PAY-03); pending seat holds are released; passengers
  // receive an in-app notification." The flight is cancelled first (FlightsService, one
  // conditional update: from then on nothing can be booked on it), then each booking on it is
  // settled in its own transaction. If the process stops in between, the sweep finishes it.
  async cancelFlight(
    flightId: string,
    moderatorUserId: string,
    reason: string | null,
  ): Promise<FlightCancellationResult> {
    const flight = await this.flightsService.cancelFlight(
      flightId,
      moderatorUserId,
      reason,
    );
    const settled = await this.settleBookingsOfCancelledFlights([
      { id: flight.id, cancellationReason: reason },
    ]);
    return { flight, ...settled };
  }

  // FLT-06: settles every booking still Pending Payment or Confirmed on one of the given
  // Cancelled flights (all of them when omitted: the sweep). Each booking in its own
  // transaction, so one failure does not stop the others; a failed one stays as it is and is
  // retried on the next sweep.
  async settleBookingsOfCancelledFlights(
    flights?: { id: string; cancellationReason: string | null }[],
  ): Promise<{ cancelledBookings: number; expiredBookings: number }> {
    const cancelled =
      flights ?? (await this.flightsService.findCancelledFlights());
    const result = { cancelledBookings: 0, expiredBookings: 0 };
    if (cancelled.length === 0) return result;
    // FLT-27: flight changes waiting for payment onto these flights release their held seats
    // ("pending seat holds are released"); the bookings they would have changed are unaffected.
    await this.changeHolds.expireForCancelledFlights(
      cancelled.map((flight) => flight.id),
    );
    const reasons = new Map(
      cancelled.map((flight) => [flight.id, flight.cancellationReason]),
    );

    const due = await this.bookingModel
      .find({
        'segments.flightId': {
          $in: cancelled.map((flight) => new Types.ObjectId(flight.id)),
        },
        status: {
          $in: [BookingStatus.PENDING_PAYMENT, BookingStatus.CONFIRMED],
        },
      })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }[]>()
      .exec();
    for (const { _id } of due) {
      try {
        const outcome = await this.settleForCancelledFlight(_id, reasons);
        if (outcome === BookingStatus.CANCELLED) result.cancelledBookings += 1;
        if (outcome === BookingStatus.EXPIRED) result.expiredBookings += 1;
      } catch (error) {
        this.logger.error(
          `Flight booking ${_id.toString()} is on a cancelled flight but could not be settled; it is retried on the next sweep`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return result;
  }

  // One booking on a cancelled flight (`reasons`: cancelled flight id -> reason), in one
  // transaction that re-reads it, so a payment confirming at the same moment is serialized
  // with it (the loser is retried and sees the winner's result):
  //   CONFIRMED -> CANCELLED (GEN-11, cancelledBy AIRLINE), 100% refund recorded in the same
  //     transaction (PAY-03), its seats returned on every segment (the other flight of a round
  //     trip too) and its seat choices released (FLT-28);
  //   PENDING_PAYMENT -> EXPIRED (GEN-11 has no Pending -> Cancelled), its holds released.
  // After the commit: the refund is sent to Stripe, the passenger is notified, and an unpaid
  // booking's PaymentIntent is cancelled. Returns the new status, or null if nothing changed.
  private async settleForCancelledFlight(
    bookingId: Types.ObjectId,
    reasons: Map<string, string | null>,
  ): Promise<BookingStatus.CANCELLED | BookingStatus.EXPIRED | null> {
    if (
      !canTransition(BookingStatus.CONFIRMED, BookingStatus.CANCELLED) ||
      !canTransition(BookingStatus.PENDING_PAYMENT, BookingStatus.EXPIRED)
    ) {
      throw new Error('GEN-11 no longer allows the FLT-06 transitions');
    }
    const settled = await withTransaction(this.connection, async (session) => {
      const booking = await this.bookingModel
        .findOne({
          _id: bookingId,
          status: {
            $in: [BookingStatus.PENDING_PAYMENT, BookingStatus.CONFIRMED],
          },
        })
        .session(session)
        .lean<StoredBooking>()
        .exec();
      if (!booking) return null;
      // The segment on the cancelled flight (the listing guarantees there is one).
      const segment =
        booking.segments.find((s) => reasons.has(s.flightId.toString())) ??
        booking.segments[0];
      const reason = reasons.get(segment.flightId.toString()) ?? null;

      if (booking.status === BookingStatus.PENDING_PAYMENT) {
        await this.bookingModel
          .updateOne(
            { _id: booking._id, status: BookingStatus.PENDING_PAYMENT },
            { $set: { status: BookingStatus.EXPIRED } },
            { session },
          )
          .exec();
        await this.releaseSeats(booking, session);
        return {
          booking,
          segment,
          reason,
          status: BookingStatus.EXPIRED as const,
        };
      }

      const refundDueMinor = booking.priceSnapshot.totalMinor;
      await this.bookingModel
        .updateOne(
          { _id: booking._id, status: BookingStatus.CONFIRMED },
          {
            $set: {
              status: BookingStatus.CANCELLED,
              cancelledAt: new Date(),
              cancelledBy: FlightCancelledBy.AIRLINE,
              cancellationReason: reason,
              refundDueMinor,
            },
          },
          { session },
        )
        .exec();
      const seats = seatsNeeded(booking.passengerCounts);
      for (const segment of booking.segments) {
        await this.flightsService.cancelConfirmedSeats(
          segment.flightId.toString(),
          segment.cabinId.toString(),
          seats,
          session,
        );
      }
      // FLT-28: the seats chosen on this booking are released with it.
      await this.seatAssignmentModel.deleteMany(
        { bookingId: booking._id },
        { session },
      );
      // FLT-27: a change of this booking waiting for payment is released with it.
      const expiredChanges = await this.changeHolds.expireInSession(
        { bookingId: booking._id },
        new Date(),
        session,
      );
      // PAY-03: "provider-initiated cancellations at 100%", from every payment that paid for it
      // (FLT-27: its paid flight changes too).
      const refundIds = await this.refundsService.recordRefunds(
        {
          bookingType: BookingType.FLIGHT,
          bookingId: booking._id,
          amountMinor: refundDueMinor,
          reason: RefundReason.PROVIDER_CANCELLATION,
          appliedPolicy: null,
          extraPayers: await this.changeHolds.paidChangePayers(
            booking._id,
            session,
          ),
        },
        session,
      );
      return {
        booking,
        segment,
        reason,
        refundIds,
        expiredChanges,
        status: BookingStatus.CANCELLED as const,
      };
    });
    if (!settled) return null;

    const { booking, segment, reason } = settled;
    if (settled.status === BookingStatus.CANCELLED) {
      await this.submitRefunds(booking._id, settled.refundIds);
      await this.changeHolds.afterExpired(settled.expiredChanges, null);
    }
    await this.notifyFlightCancelled(booking, segment, reason, settled.status);
    if (settled.status === BookingStatus.EXPIRED) {
      try {
        await this.paymentsService.onBookingExpired(
          BookingType.FLIGHT,
          booking._id.toString(),
        );
      } catch (error) {
        this.logger.error(
          `Flight booking ${booking._id.toString()} was released, but the payment hook failed`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return settled.status;
  }

  // FLT-06 / GEN-01: "passengers receive an in-app notification" (also emailed). Best effort:
  // a notification that cannot be stored is logged and never undoes the cancellation.
  private async notifyFlightCancelled(
    booking: StoredBooking,
    segment: StoredBooking['segments'][number],
    reason: string | null,
    status: BookingStatus.CANCELLED | BookingStatus.EXPIRED,
  ): Promise<void> {
    const { flightNumber, originAirportId, destinationAirportId } =
      segment.flightSnapshot;
    const flight = `Flight ${flightNumber} from ${originAirportId} to ${destinationAirportId} was cancelled by the airline.`;
    const why = reason ? ` Reason: ${reason}.` : '';
    const { totalMinor, currency } = booking.priceSnapshot;
    const reference = booking.bookingReference
      ? ` ${booking.bookingReference}`
      : '';
    const message =
      status === BookingStatus.CANCELLED
        ? `${flight}${why} Your booking${reference} is cancelled, and the full amount of ${(totalMinor / 100).toFixed(2)} ${currency} is being refunded to your card.`
        : `${flight}${why} Your unpaid booking was released. If a payment for it was in progress, it will be refunded in full.`;
    try {
      await this.notificationsService.notify(booking.userId, {
        type: NotificationType.FLIGHT_CANCELLED,
        title: 'Flight cancelled',
        message,
        payload: {
          bookingType: BookingType.FLIGHT,
          bookingId: booking._id.toString(),
          flightId: segment.flightId.toString(),
        },
      });
    } catch (error) {
      this.logger.error(
        `Flight booking ${booking._id.toString()} was settled after its flight was cancelled, but its notification failed`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  // ---------- FLT-26: the traveler cancels their booking ----------

  // FLT-26: "after viewing the refund amount computed from the airline's tiers". The owner's
  // booking (anyone else's -> 404, ACC-11) with what cancelling now would refund, or why it can't
  // be cancelled. Read only.
  async getCancellationQuote(
    userId: string,
    id: string,
    now = new Date(),
  ): Promise<CancellationQuote> {
    if (!isValidObjectId(id)) throw bookingNotFound();
    const booking = await this.bookingModel
      .findOne({ _id: id, userId: new Types.ObjectId(userId) })
      .lean<StoredBooking>()
      .exec();
    if (!booking) throw bookingNotFound();
    const flights = await this.flightsService.findFlightsForBooking(
      booking.segments.map((segment) => segment.flightId.toString()),
    );
    return quoteCancellation(booking, flights, now).quote;
  }

  // FLT-26: "The booking becomes Cancelled, its seats return to inventory and a refund is created
  // (PAY-03). Cancellation after departure is blocked." One transaction that re-reads the booking
  // and its live flights, so a parallel cancel, the FLT-06 settlement or a confirmation racing it
  // is serialized with it (the loser is retried and sees the winner's result):
  //   - the quote is recomputed; it must still be cancellable and equal what the user saw
  //     (expectedRefundMinor), or nothing changes (409 REFUND_CHANGED with the new quote);
  //   - CONFIRMED -> CANCELLED (GEN-11, cancelledBy USER, refundDueMinor), seats returned on every
  //     segment (a round trip is cancelled as a whole, FLT-12(a)), seat choices released (FLT-28),
  //     and the refund recorded (PAY-03; a refund of 0 records none).
  // After the commit the refund is sent to Stripe and the user is notified (GEN-01).
  async cancelByUser(
    userId: string,
    id: string,
    expectedRefundMinor: number,
    now = new Date(),
  ): Promise<BookingView> {
    if (!canTransition(BookingStatus.CONFIRMED, BookingStatus.CANCELLED)) {
      throw new Error('GEN-11 no longer allows CONFIRMED -> CANCELLED');
    }
    if (!isValidObjectId(id)) throw bookingNotFound();
    const cancelled = await withTransaction(
      this.connection,
      async (session) => {
        const booking = await this.bookingModel
          .findOne({ _id: id, userId: new Types.ObjectId(userId) })
          .session(session)
          .lean<StoredBooking>()
          .exec();
        if (!booking) throw bookingNotFound();
        const flights = await this.flightsService.findFlightsForBooking(
          booking.segments.map((segment) => segment.flightId.toString()),
          session,
        );
        const { quote, refund } = quoteCancellation(booking, flights, now);
        if (quote.reason)
          throw cancellationBlocked(quote.reason, booking.status);
        if (quote.refundMinor !== expectedRefundMinor) {
          throw refundChanged(quote);
        }

        const updated = await this.bookingModel
          .updateOne(
            { _id: booking._id, status: BookingStatus.CONFIRMED },
            {
              $set: {
                status: BookingStatus.CANCELLED,
                cancelledAt: now,
                cancelledBy: FlightCancelledBy.USER,
                cancellationReason: null,
                refundDueMinor: quote.refundMinor,
              },
            },
            { session },
          )
          .exec();
        if (updated.modifiedCount !== 1) {
          throw cancellationBlocked('NOT_CONFIRMED', booking.status);
        }
        const seats = seatsNeeded(booking.passengerCounts);
        for (const segment of booking.segments) {
          await this.flightsService.cancelConfirmedSeats(
            segment.flightId.toString(),
            segment.cabinId.toString(),
            seats,
            session,
          );
        }
        // FLT-28: the seats chosen on this booking are released with it.
        await this.seatAssignmentModel.deleteMany(
          { bookingId: booking._id },
          { session },
        );
        // FLT-27: a change of this booking waiting for payment is released with it.
        const expiredChanges = await this.changeHolds.expireInSession(
          { bookingId: booking._id },
          now,
          session,
        );
        // PAY-03: the tier refund on the whole amount paid, from every payment that paid for it
        // (FLT-27: its paid flight changes too). A refund of 0 records nothing.
        const refundIds =
          quote.refundMinor > 0 && refund.matchedTierMinHours !== null
            ? await this.refundsService.recordRefunds(
                {
                  bookingType: BookingType.FLIGHT,
                  bookingId: booking._id,
                  amountMinor: quote.refundMinor,
                  reason: RefundReason.USER_CANCELLATION,
                  appliedPolicy: {
                    policyVersion: refund.policyVersion ?? 0,
                    hoursBefore: refund.hoursBefore,
                    matchedTierMinHours: refund.matchedTierMinHours,
                    refundPercent: refund.refundPercent,
                    flatFeeMinor: refund.flatFeeMinor,
                  },
                  extraPayers: await this.changeHolds.paidChangePayers(
                    booking._id,
                    session,
                  ),
                },
                session,
              )
            : [];
        return {
          booking,
          refundMinor: quote.refundMinor,
          refundIds,
          expiredChanges,
        };
      },
    );

    await this.submitRefunds(cancelled.booking._id, cancelled.refundIds);
    await this.changeHolds.afterExpired(cancelled.expiredChanges, null);
    await this.notifyCancelledByUser(cancelled.booking, cancelled.refundMinor);
    return this.getForUser(userId, id);
  }

  // PAY-03: after the commit, each recorded refund goes to Stripe. A failure is logged: the refund
  // was recorded in the same transaction as its cause, and the refund sweep sends it.
  async submitRefunds(
    bookingId: Types.ObjectId,
    refundIds: Types.ObjectId[],
  ): Promise<void> {
    for (const refundId of refundIds) {
      try {
        await this.refundsService.submitRefund(refundId);
      } catch (error) {
        this.logger.error(
          `Flight booking ${bookingId.toString()}: refund ${refundId.toString()} could not be sent yet`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }

  // GEN-01: "cancellation" (also emailed, GEN-01b), sent even when nothing is refunded; a
  // refund sends its own REFUND_ISSUED. Best effort: never undoes the cancellation.
  private async notifyCancelledByUser(
    booking: StoredBooking,
    refundMinor: number,
  ): Promise<void> {
    const flights = booking.segments
      .map(
        (segment) =>
          `${segment.flightSnapshot.flightNumber} ${segment.flightSnapshot.originAirportId}-${segment.flightSnapshot.destinationAirportId}`,
      )
      .join(' and ');
    const { currency } = booking.priceSnapshot;
    const refund =
      refundMinor > 0
        ? `A refund of ${(refundMinor / 100).toFixed(2)} ${currency} is on its way to your card.`
        : "Under the airline's cancellation policy, no refund is due.";
    try {
      await this.notificationsService.notify(booking.userId, {
        type: NotificationType.BOOKING_CANCELLED,
        title: 'Booking cancelled',
        message: `Your flight booking ${booking.bookingReference ?? ''} (${flights}) is cancelled. ${refund}`,
        payload: {
          bookingType: BookingType.FLIGHT,
          bookingId: booking._id.toString(),
        },
      });
    } catch (error) {
      this.logger.error(
        `Flight booking ${booking._id.toString()} was cancelled, but its notification failed`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  // ---------- Validation and pricing ----------

  private async prepare(
    dto: FlightBookingRequestDto,
    now: Date,
    session?: ClientSession,
  ): Promise<PreparedBooking> {
    // OUTBOUND first, then RETURN.
    const ordered = [...dto.segments].sort((a, b) =>
      a.direction === b.direction
        ? 0
        : a.direction === TripDirection.OUTBOUND
          ? -1
          : 1,
    );
    const flights = await this.flightsService.findFlightsForBooking(
      ordered.map((segment) => segment.flightId),
      session,
    );
    const segments = ordered.map((segment) => {
      const flight = flights.get(segment.flightId);
      if (!flight || !flight.airline.active) throw flightNotFound();
      const cabin = flight.cabins.find((each) => each.id === segment.cabinId);
      if (!cabin) throw cabinNotFound();
      if (
        flight.status !== FlightStatus.SCHEDULED ||
        flight.departureUtc.getTime() <= now.getTime()
      ) {
        throw flightNotBookable();
      }
      return { direction: segment.direction, flight, cabin };
    });
    if (segments.length === 2) {
      this.assertRoundTrip(segments[0].flight, segments[1].flight);
    }

    const passengers = this.validatePassengers(dto, segments, now);
    const counts = countPassengers(passengers);
    if (counts.adults === 0) {
      throw fieldError('passengers', 'At least one adult is required');
    }
    if (counts.infants > counts.adults) {
      throw fieldError(
        'passengers',
        'There cannot be more infants than adults',
      );
    }

    const bagsByDirection = new Map<TripDirection, number>();
    for (const passenger of passengers) {
      for (const bags of passenger.extraBags) {
        bagsByDirection.set(
          bags.direction,
          (bagsByDirection.get(bags.direction) ?? 0) + bags.count,
        );
      }
    }
    const price = priceBooking(
      segments.map((segment) => ({
        direction: segment.direction,
        fares: segment.cabin.fares,
        currency: segment.cabin.currency,
        extraBagPriceMinor:
          segment.flight.airline.baggagePolicy?.extraBag.priceMinor ?? null,
      })),
      counts,
      bagsByDirection,
    );

    return {
      tripType: dto.tripType,
      segments,
      passengers,
      counts,
      seats: seatsNeeded(counts),
      price,
    };
  }

  // FLT-19 and FLT-12(b): each passenger's type must match their age on the departure date (the
  // local date at the departure airport of the first flight), and their extra bags must respect
  // the airline's maximum (FLT-08) and the cabin's maximum weight per bag (FLT-04).
  private validatePassengers(
    dto: FlightBookingRequestDto,
    segments: PreparedBooking['segments'],
    now: Date,
  ): BookingSummary['passengers'] {
    const departureDate = segments[0].flight.departureLocalDate;
    const latestToday = new Date(now.getTime() + LATEST_ZONE_OFFSET_MS)
      .toISOString()
      .slice(0, 10);
    const segmentByDirection = new Map(
      segments.map((segment) => [segment.direction, segment]),
    );

    return dto.passengers.map((passenger, index) => {
      const path = `passengers.${index}`;
      if (passenger.dateOfBirth > latestToday) {
        throw fieldError(
          `${path}.dateOfBirth`,
          'dateOfBirth cannot be in the future',
        );
      }
      if (passenger.dateOfBirth > departureDate) {
        throw fieldError(
          `${path}.dateOfBirth`,
          'dateOfBirth cannot be after the departure date',
        );
      }
      const age = ageOn(passenger.dateOfBirth, departureDate);
      const expected = passengerTypeForAge(age);
      if (passenger.passengerType !== expected) {
        throw fieldError(
          `${path}.passengerType`,
          `passengerType must be ${expected}: the passenger is ${age} on the departure date ${departureDate}`,
        );
      }

      const extraBags = passenger.extraBags ?? [];
      const seen = new Set<TripDirection>();
      for (const bags of extraBags) {
        if (seen.has(bags.direction)) {
          throw fieldError(
            `${path}.extraBags`,
            `Only one extraBags entry per direction (${bags.direction} appears twice)`,
          );
        }
        seen.add(bags.direction);
        const segment = segmentByDirection.get(bags.direction);
        if (!segment) {
          throw fieldError(
            `${path}.extraBags`,
            `This booking has no ${bags.direction} flight`,
          );
        }
        const max =
          segment.flight.airline.baggagePolicy?.extraBag
            .maxExtraBagsPerPassenger ?? 0;
        if (bags.count > max) {
          throw fieldError(
            `${path}.extraBags`,
            max === 0
              ? `${segment.flight.airline.name} does not allow extra bags on this flight`
              : `At most ${max} extra bag(s) per passenger on the ${bags.direction} flight`,
          );
        }
        if (bags.weightKgPerBag > segment.cabin.maxWeightKgPerBag) {
          throw fieldError(
            `${path}.extraBags`,
            `Each extra bag can weigh at most ${segment.cabin.maxWeightKgPerBag} kg in this cabin`,
          );
        }
      }

      return {
        fullName: passenger.fullName,
        passengerType: passenger.passengerType,
        dateOfBirth: passenger.dateOfBirth,
        documentNumber: passenger.documentNumber,
        extraBags: extraBags.map((bags) => ({
          direction: bags.direction,
          count: bags.count,
          weightKgPerBag: bags.weightKgPerBag,
        })),
      };
    });
  }

  // FLT-12(a): the return leaves from the outbound's destination, goes back to its origin, and
  // departs after the outbound arrives.
  private assertRoundTrip(
    outbound: FlightForBooking,
    inbound: FlightForBooking,
  ): void {
    if (
      inbound.originAirportId !== outbound.destinationAirportId ||
      inbound.destinationAirportId !== outbound.originAirportId
    ) {
      throw fieldError(
        'segments',
        "The return flight must go from the outbound's destination back to its origin",
      );
    }
    if (inbound.departureUtc.getTime() <= outbound.arrivalUtc.getTime()) {
      throw fieldError(
        'segments',
        'The return flight must depart after the outbound flight arrives',
      );
    }
  }

  private async releaseSeats(
    booking: StoredBooking,
    session: ClientSession,
  ): Promise<void> {
    const seats = seatsNeeded(booking.passengerCounts);
    for (const segment of booking.segments) {
      await this.flightsService.releaseSeats(
        segment.flightId.toString(),
        segment.cabinId.toString(),
        seats,
        session,
      );
    }
    // FLT-28: the seats chosen on this booking are released with it.
    await this.seatAssignmentModel.deleteMany(
      { bookingId: booking._id },
      { session },
    );
  }

  private toSummary(prepared: PreparedBooking): BookingSummary {
    return {
      tripType: prepared.tripType,
      segments: prepared.segments.map(({ direction, flight, cabin }) => ({
        direction,
        flight: {
          id: flight.id,
          flightNumber: flight.flightNumber,
          airline: {
            id: flight.airline.id,
            name: flight.airline.name,
            code: flight.airline.code,
          },
          originAirportId: flight.originAirportId,
          destinationAirportId: flight.destinationAirportId,
          departure: flightTime(flight.departureUtc, flight.originTimeZone),
          arrival: flightTime(flight.arrivalUtc, flight.destinationTimeZone),
        },
        cabin: { id: cabin.id, cabinClass: cabin.cabinClass },
      })),
      passengers: prepared.passengers,
      passengerCounts: prepared.counts,
      price: prepared.price,
    };
  }

  private toBookingDocument(
    userId: string,
    prepared: PreparedBooking,
    holdExpiresAt: Date,
  ) {
    const airlines = new Map(
      prepared.segments.map(({ flight }) => [
        flight.airline.id,
        flight.airline,
      ]),
    );
    return {
      userId: new Types.ObjectId(userId),
      tripType: prepared.tripType,
      segments: prepared.segments.map(({ direction, flight, cabin }) => ({
        direction,
        flightId: new Types.ObjectId(flight.id),
        cabinId: new Types.ObjectId(cabin.id),
        cabinClass: cabin.cabinClass,
        flightSnapshot: {
          airlineId: new Types.ObjectId(flight.airline.id),
          airlineName: flight.airline.name,
          airlineCode: flight.airline.code,
          flightNumber: flight.flightNumber,
          originAirportId: flight.originAirportId,
          originCode: flight.originAirportId,
          originTimeZone: flight.originTimeZone,
          destinationAirportId: flight.destinationAirportId,
          destinationCode: flight.destinationAirportId,
          destinationTimeZone: flight.destinationTimeZone,
          departureUtc: flight.departureUtc,
          arrivalUtc: flight.arrivalUtc,
        },
        fareSnapshot: { ...cabin.fares, currency: cabin.currency },
      })),
      passengers: prepared.passengers,
      passengerCounts: prepared.counts,
      priceSnapshot: prepared.price,
      // The policies the booking was made under (FLT-08 extra bags; FLT-09 cancellation tiers,
      // used later by FLT-26 refunds).
      policySnapshots: [...airlines.values()].map((airline) => ({
        airlineId: new Types.ObjectId(airline.id),
        airlineName: airline.name,
        ...(airline.baggagePolicy && { baggagePolicy: airline.baggagePolicy }),
        ...(airline.cancellationPolicy && {
          cancellationPolicy: airline.cancellationPolicy,
        }),
      })),
      status: BookingStatus.PENDING_PAYMENT,
      holdExpiresAt,
    };
  }
}
