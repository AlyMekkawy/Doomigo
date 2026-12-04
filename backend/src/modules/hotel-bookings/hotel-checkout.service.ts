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
} from '../../common/booking/booking-reference';
import type { CancellationPolicy } from '../../common/schemas/cancellation-policy.schema';
import { withTransaction } from '../../common/database/with-transaction';
import { BookingStatus, PaymentStatus } from '../../common/enums/shared.enums';
import {
  COMPLETION_SWEEP_CRON,
  DEFAULT_CHECK_OUT_TIME,
  HOLD_SWEEP_CRON,
  HOTEL_HOLD_MINUTES,
} from '../../config/business.constants';
import { localDateTimeToUtc } from '../flights/utils/flight-time.util';
import { canTransition } from '../flight-bookings/booking-lifecycle';
import { tierRefund } from '../flight-bookings/booking-rules';
import type {
  CancellationPolicyValue,
  TierRefundValue,
} from '../flight-bookings/booking-rules';
import {
  HotelsService,
  stayNights,
  todayInZone,
} from '../hotels/hotels.service';
import type { HotelForBooking, RoomForBooking } from '../hotels/hotels.service';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import type {
  ConfirmOutcome,
  HotelPoliciesView,
  PayableBooking,
  PaymentBookingHandler,
} from '../payments/payment-booking-handler';
import { BookingType, RefundReason } from '../payments/payments.enums';
import { PaymentsService } from '../payments/payments.service';
import { RefundsService } from '../payments/refunds.service';
import { UsersService } from '../users/users.service';
import type { RefundView } from '../payments/refunds.service';
import type { Paginated } from '../../common/dto/pagination-query.dto';
import { CreateHotelBookingDto } from './dto/create-hotel-booking.dto';
import { HotelBookingGroup, HotelCancelledBy } from './hotel-bookings.enums';
import { HotelBookingsService } from './hotel-bookings.service';
import type { ReviewView } from './hotel-bookings.service';
import { HotelBooking } from './schemas/hotel-booking.schema';

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const HOURS_PER_DAY = 24;

// ---------- Views ----------

// HTL-16 / HTL-18: the reservation as its owner sees it. HTL-17: once Confirmed, also what the
// confirmation page shows (the reference and when it was confirmed).
export interface HotelReservationView {
  id: string;
  status: BookingStatus;
  bookingReference: string | null;
  confirmedAt: Date | null;
  paymentStatus: PaymentStatus | null;
  holdExpiresAt: Date;
  createdAt: Date;
  hotel: { id: string; name: string | null };
  checkInDate: string;
  checkOutDate: string;
  nightCount: number;
  guestCount: number;
  rooms: {
    roomId: string;
    roomNumber: string;
    roomType: string;
    maxOccupancy: number;
    adults: number;
    childAges: number[];
    pricePerNightMinor: number;
    nights: { localDate: string; priceMinor: number }[];
    subtotalMinor: number;
  }[];
  price: { currency: string; totalMinor: number };
  // PAY-03: the reservation's refund and its status (Pending, Refunded, Failed), or null.
  refund: RefundView | null;
  // HTL-23: the guest's review of this stay (hidden or not), or null.
  review: ReviewView | null;
  // HTL-21: who cancelled it, when, and the refund due under the tiers (all null unless
  // Cancelled).
  cancelledAt: Date | null;
  cancelledBy: HotelCancelledBy | null;
  cancellationReason: string | null;
  refundDueMinor: number | null;
}

// HTL-21: why the reservation can't be cancelled by its guest: it is not Confirmed (GEN-11:
// Pending Payment only expires), or the check-in date has come in the hotel's zone ("before the
// check-in date").
export type HotelCancellationBlock = 'NOT_CONFIRMED' | 'CHECK_IN_REACHED';

// HTL-21: "after viewing the refund computed from the hotel's tiers (HTL-10) on the full total".
export interface HotelCancellationQuote {
  bookingId: string;
  cancellable: boolean;
  reason: HotelCancellationBlock | null;
  paidMinor: number;
  currency: string;
  refundMinor: number;
  refundPercent: number;
  flatFeeMinor: number;
  hoursBeforeCheckIn: number;
  policy: {
    hotelId: string;
    hotelName: string | null;
    refundable: boolean;
    tiers: { daysBeforeCheckIn: number; refundPercent: number; flatFeeMinor: number }[];
  };
}

// The policies a cancellation is judged by: the reservation's snapshot (PAY-02), or the hotel's
// current ones for a reservation made before snapshots existed.
export interface HotelCancellationPolicies {
  cancellationPolicy: CancellationPolicyValue | null;
  checkInTime: string;
  timeZone: string;
}

// HTL-20: one row of the user's reservation list: reference, hotel, rooms, dates, guests, total
// and status. The full details are GET /api/hotel-bookings/:id.
export interface HotelReservationSummary {
  id: string;
  status: BookingStatus;
  bookingReference: string | null;
  hotel: { id: string; name: string | null };
  rooms: {
    roomId: string;
    roomNumber: string;
    roomType: string;
    adults: number;
    childAges: number[];
  }[];
  checkInDate: string;
  checkOutDate: string;
  nightCount: number;
  guestCount: number;
  price: { currency: string; totalMinor: number };
  createdAt: Date;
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

// An unknown hotel and a deactivated one look the same (ACC-15).
const hotelNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Hotel not found',
  });

const roomNotFound = (field: string) =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Room not found in this hotel',
    details: { [field]: ['Room not found in this hotel'] },
  });

const reservationNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Reservation not found',
  });

// HTL-18: "If any room overlaps a Confirmed reservation, an unexpired hold or a blocked range,
// the whole request is rejected and nothing is held." Also a room that is deactivated or deleted
// (HTL-06), or a night the room is not bookable on (HTL-04).
const roomsUnavailable = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'ROOMS_UNAVAILABLE',
    message:
      'One or more of the rooms are not available for these dates; nothing was held',
  });

// PAY-01: the 10-minute hold has ended, so the reservation can no longer be paid.
const holdExpired = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'HOLD_EXPIRED',
    message: 'The hold on these rooms has ended; please book again',
  });

// PAY-02: "Payment is blocked until accepted".
const policiesNotAccepted = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'POLICIES_NOT_ACCEPTED',
    message: "Accept the hotel's policies before paying",
  });

// PAY-01: only a Pending Payment reservation can be paid.
const notPendingPayment = (status: BookingStatus) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'INVALID_STATE_TRANSITION',
    message: `The reservation is ${status.toLowerCase().replace('_', ' ')}, not pending payment`,
  });

// A reservation whose transaction kept conflicting with parallel writes until withTransaction's
// retry deadline: nothing was written; the user can retry.
const reservationBusy = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'CONFLICT',
    message: 'The hotel is busy right now; nothing was held. Please try again.',
  });

// HTL-21: the guest can't cancel this reservation (see HotelCancellationBlock).
const cancellationBlocked = (
  reason: HotelCancellationBlock,
  status: BookingStatus,
) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    ...(reason === 'CHECK_IN_REACHED'
      ? {
          code: 'CHECK_IN_REACHED',
          message:
            'The check-in date has come: the reservation can no longer be cancelled',
        }
      : {
          code: 'INVALID_STATE_TRANSITION',
          message: `Only a Confirmed reservation can be cancelled; this one is ${status}`,
        }),
  });

// HTL-21: the refund now differs from the amount the guest saw and confirmed (a tier boundary
// passed in between). Nothing was changed; the new quote is in details.
const refundChanged = (quote: HotelCancellationQuote) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'REFUND_CHANGED',
    message:
      'The refund has changed since you viewed it; review the new amount and confirm again',
    details: { quote },
  });

// A WriteConflict, or anything MongoDB labels TransientTransactionError (the same check as
// withTransaction, which has already retried it until its deadline).
const isTransientTransactionError = (error: unknown): boolean => {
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

// HTL-18 / PAY-01 / HTL-17: a reservation a payment may still be taken for: Pending Payment and
// inside its 10-minute hold. Use it in every conditional write of those steps, so the hold is
// enforced exactly, even before the expiry sweep has run.
export const pendingAndUnexpired = (now: Date) => ({
  status: BookingStatus.PENDING_PAYMENT,
  holdExpiresAt: { $gt: now },
});

// HTL-18: a Pending Payment reservation whose hold has passed: it must become Expired.
const pendingAndExpired = (now: Date) => ({
  status: BookingStatus.PENDING_PAYMENT,
  holdExpiresAt: { $lte: now },
});

// ---------- Stay completion (GEN-11) ----------

const shiftDate = (date: string, days: number): string => {
  const shifted = new Date(`${date}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
};

// What the completion sweep reads of a Confirmed reservation.
interface StoredStayEnd {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  hotelId: Types.ObjectId;
  bookingReference?: string | null;
  checkOutDate: string;
  policySnapshot?: { checkOutTime?: string; timeZone?: string } | null;
}

// The instant the stay ends: the check-out date at the snapshotted check-out time, in the
// snapshotted hotel zone. Without a snapshot: DEFAULT_CHECK_OUT_TIME in UTC. A check-out time
// that never happens that day (skipped when clocks go forward) means one hour later.
export const stayEndsAt = ({
  checkOutDate,
  policySnapshot,
}: Pick<StoredStayEnd, 'checkOutDate' | 'policySnapshot'>): Date =>
  hotelLocalInstant(
    checkOutDate,
    policySnapshot?.checkOutTime ?? DEFAULT_CHECK_OUT_TIME,
    policySnapshot?.timeZone ?? 'UTC',
  );

// A hotel's local date and HH:mm time as an instant. A time that never happens that day (skipped
// when clocks go forward) means one hour later; if that fails too, the time is read as UTC.
export const hotelLocalInstant = (
  date: string,
  time: string,
  zone: string,
): Date => {
  try {
    return localDateTimeToUtc(`${date}T${time}`, zone);
  } catch {
    const [hour, minute] = time.split(':').map(Number);
    if (hour < 23) {
      try {
        const later = `${String(hour + 1).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
        return localDateTimeToUtc(`${date}T${later}`, zone);
      } catch {
        // Fall through to UTC.
      }
    }
    return new Date(`${date}T${time}:00.000Z`);
  }
};

// HTL-21 / SCHEMA.md §0.4: "check-in" for the refund tiers is the check-in date at the hotel's
// check-in time, in the hotel's zone.
export const checkInAt = (
  checkInDate: string,
  policies: Pick<HotelCancellationPolicies, 'checkInTime' | 'timeZone'>,
): Date =>
  hotelLocalInstant(checkInDate, policies.checkInTime, policies.timeZone);

// HTL-21: what cancelling the reservation now would refund, or why it can't be cancelled. The
// hotel's tiers (HTL-10, as snapshotted at the hold) are applied to the full total paid by the
// hours left before check-in (SCHEMA.md §0.4). A blocked cancellation quotes no refund.
export const quoteHotelCancellation = (
  reservation: Pick<
    StoredReservation,
    '_id' | 'hotelId' | 'status' | 'checkInDate' | 'priceSnapshot'
  >,
  policies: HotelCancellationPolicies,
  hotelName: string | null,
  now: Date,
): {
  quote: HotelCancellationQuote;
  refund: TierRefundValue & { hoursBefore: number };
} => {
  const paidMinor = reservation.priceSnapshot.totalMinor;
  const hoursBefore =
    (checkInAt(reservation.checkInDate, policies).getTime() - now.getTime()) /
    MS_PER_HOUR;
  const refund = {
    ...tierRefund(policies.cancellationPolicy, hoursBefore, paidMinor),
    hoursBefore,
  };
  const reason: HotelCancellationBlock | null =
    reservation.status !== BookingStatus.CONFIRMED
      ? 'NOT_CONFIRMED'
      : todayInZone(policies.timeZone, now) >= reservation.checkInDate
        ? 'CHECK_IN_REACHED'
        : null;
  const tiers = (policies.cancellationPolicy?.tiers ?? [])
    .map((tier) => ({
      daysBeforeCheckIn: tier.minHoursBefore / HOURS_PER_DAY,
      refundPercent: tier.refundPercent,
      flatFeeMinor: tier.flatFeeMinor ?? 0,
    }))
    .sort((a, b) => b.daysBeforeCheckIn - a.daysBeforeCheckIn);
  return {
    refund,
    quote: {
      bookingId: reservation._id.toString(),
      cancellable: reason === null,
      reason,
      paidMinor,
      currency: reservation.priceSnapshot.currency,
      refundMinor: reason ? 0 : refund.refundMinor,
      refundPercent: reason ? 0 : refund.refundPercent,
      flatFeeMinor: reason ? 0 : refund.flatFeeMinor,
      hoursBeforeCheckIn: Math.max(0, hoursBefore),
      policy: {
        hotelId: reservation.hotelId.toString(),
        hotelName,
        refundable:
          (policies.cancellationPolicy?.refundable ?? false) &&
          tiers.length > 0,
        tiers,
      },
    },
  };
};

// ---------- Pricing ----------

// HTL-16: "The total price is the sum over rooms of nights x that room's price at booking time."
export const priceRoom = (
  nights: string[],
  pricePerNightMinor: number,
): {
  nights: { localDate: string; priceMinor: number }[];
  subtotalMinor: number;
} => ({
  nights: nights.map((localDate) => ({
    localDate,
    priceMinor: pricePerNightMinor,
  })),
  subtotalMinor: nights.length * pricePerNightMinor,
});

// ---------- Stored shape ----------

interface StoredReservation {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  hotelId: Types.ObjectId;
  rooms: {
    roomId: Types.ObjectId;
    roomNumber: string;
    roomType: string;
    maxOccupancy: number;
    adults: number;
    childAges: number[];
    pricePerNightMinor: number;
    nights: { localDate: string; priceMinor: number }[];
    subtotalMinor: number;
  }[];
  checkInDate: string;
  checkOutDate: string;
  nightCount: number;
  guestCount: number;
  status: BookingStatus;
  holdExpiresAt: Date;
  priceSnapshot: { currency: string; totalMinor: number };
  bookingReference?: string | null;
  confirmedAt?: Date | null;
  paymentStatus?: PaymentStatus | null;
  latestPaymentId?: Types.ObjectId | null;
  policySnapshot?: {
    cancellationPolicy: CancellationPolicy | null;
    houseRules?: string | null;
    checkInTime: string;
    checkOutTime: string;
    timeZone: string;
  } | null;
  policyAcceptedAt?: Date | null;
  cancelledAt?: Date | null;
  cancelledBy?: HotelCancelledBy | null;
  cancellationReason?: string | null;
  refundDueMinor?: number | null;
  createdAt: Date;
}

const toView = (
  reservation: StoredReservation,
  hotelName: string | null,
  refund: RefundView | null = null,
  review: ReviewView | null = null,
): HotelReservationView => ({
  refund,
  review,
  id: reservation._id.toString(),
  status: reservation.status,
  bookingReference: reservation.bookingReference ?? null,
  confirmedAt: reservation.confirmedAt ?? null,
  paymentStatus: reservation.paymentStatus ?? null,
  holdExpiresAt: reservation.holdExpiresAt,
  createdAt: reservation.createdAt,
  hotel: { id: reservation.hotelId.toString(), name: hotelName },
  checkInDate: reservation.checkInDate,
  checkOutDate: reservation.checkOutDate,
  nightCount: reservation.nightCount,
  guestCount: reservation.guestCount,
  rooms: reservation.rooms.map((room) => ({
    roomId: room.roomId.toString(),
    roomNumber: room.roomNumber,
    roomType: room.roomType,
    maxOccupancy: room.maxOccupancy,
    adults: room.adults,
    childAges: [...room.childAges],
    pricePerNightMinor: room.pricePerNightMinor,
    nights: room.nights.map(({ localDate, priceMinor }) => ({
      localDate,
      priceMinor,
    })),
    subtotalMinor: room.subtotalMinor,
  })),
  price: {
    currency: reservation.priceSnapshot.currency,
    totalMinor: reservation.priceSnapshot.totalMinor,
  },
  cancelledAt: reservation.cancelledAt ?? null,
  cancelledBy: reservation.cancelledBy ?? null,
  cancellationReason: reservation.cancellationReason ?? null,
  refundDueMinor: reservation.refundDueMinor ?? null,
});

type StoredSummary = Pick<
  StoredReservation,
  | '_id'
  | 'hotelId'
  | 'rooms'
  | 'checkInDate'
  | 'checkOutDate'
  | 'nightCount'
  | 'guestCount'
  | 'status'
  | 'priceSnapshot'
  | 'bookingReference'
  | 'cancelledAt'
  | 'createdAt'
>;

const SUMMARY_FIELDS = {
  hotelId: 1,
  'rooms.roomId': 1,
  'rooms.roomNumber': 1,
  'rooms.roomType': 1,
  'rooms.adults': 1,
  'rooms.childAges': 1,
  checkInDate: 1,
  checkOutDate: 1,
  nightCount: 1,
  guestCount: 1,
  status: 1,
  priceSnapshot: 1,
  bookingReference: 1,
  cancelledAt: 1,
  createdAt: 1,
} as const;

const toSummary = (
  reservation: StoredSummary,
  hotelName: string | null,
): HotelReservationSummary => ({
  id: reservation._id.toString(),
  status: reservation.status,
  bookingReference: reservation.bookingReference ?? null,
  hotel: { id: reservation.hotelId.toString(), name: hotelName },
  rooms: reservation.rooms.map((room) => ({
    roomId: room.roomId.toString(),
    roomNumber: room.roomNumber,
    roomType: room.roomType,
    adults: room.adults,
    childAges: [...room.childAges],
  })),
  checkInDate: reservation.checkInDate,
  checkOutDate: reservation.checkOutDate,
  nightCount: reservation.nightCount,
  guestCount: reservation.guestCount,
  price: {
    currency: reservation.priceSnapshot.currency,
    totalMinor: reservation.priceSnapshot.totalMinor,
  },
  createdAt: reservation.createdAt,
  cancelledAt: reservation.cancelledAt ?? null,
});

// HTL-20: today's date (YYYY-MM-DD) in the reservation's hotel time zone, computed by MongoDB so
// the grouping is exact per hotel and still paginates in the database. The zone is the one
// snapshotted at the hold; UTC if there is none.
const todayInHotelZone = (now: Date) => ({
  $dateToString: {
    date: now,
    format: '%Y-%m-%d',
    timezone: { $ifNull: ['$policySnapshot.timeZone', 'UTC'] },
  },
});

// HTL-20: which of the user's reservations are in a group, and their order. Only reservations
// that were booked are listed: Pending Payment (an unpaid hold) and Expired never are.
// Upcoming: Confirmed and not checked out yet (a stay in progress included), soonest first.
// Past: Completed, or Confirmed with check-out before today (a finished stay stays Confirmed
// until the GEN-11 completion sweep, after check-out time), most recent first. Cancelled: most
// recently cancelled first.
const groupQuery = (
  group: HotelBookingGroup,
  now: Date,
): { filter: QueryFilter<HotelBooking>; sort: Record<string, 1 | -1> } => {
  switch (group) {
    case HotelBookingGroup.UPCOMING:
      return {
        filter: {
          status: BookingStatus.CONFIRMED,
          $expr: { $gte: ['$checkOutDate', todayInHotelZone(now)] },
        },
        sort: { checkInDate: 1, _id: 1 },
      };
    case HotelBookingGroup.PAST:
      return {
        filter: {
          $or: [
            { status: BookingStatus.COMPLETED },
            {
              status: BookingStatus.CONFIRMED,
              $expr: { $lt: ['$checkOutDate', todayInHotelZone(now)] },
            },
          ],
        },
        sort: { checkOutDate: -1, _id: -1 },
      };
    case HotelBookingGroup.CANCELLED:
      return {
        filter: { status: BookingStatus.CANCELLED },
        sort: { cancelledAt: -1, _id: -1 },
      };
  }
};

// HTL-16: "book one or more available rooms in the same hotel for the same dates in one
// reservation, assigning adults and children (ages 0-17) to each room, with at least one adult
// per reservation. No room's guests may exceed its maximum occupancy."
// HTL-18: "When a user proceeds to payment, the system shall hold all selected rooms together for
// 10 minutes as one Pending Payment reservation. If any room overlaps a Confirmed reservation, an
// unexpired hold or a blocked range, the whole request is rejected and nothing is held. If
// payment does not succeed within the hold, the reservation becomes Expired and the rooms are
// released. Dates must satisfy check-out after check-in and check-in not in the past."
@Injectable()
export class HotelCheckoutService
  implements OnModuleInit, PaymentBookingHandler
{
  private readonly logger = new Logger(HotelCheckoutService.name);

  constructor(
    @InjectModel(HotelBooking.name)
    private readonly reservationModel: Model<HotelBooking>,
    @InjectConnection() private readonly connection: Connection,
    private readonly hotelsService: HotelsService,
    private readonly paymentsService: PaymentsService,
    private readonly notificationsService: NotificationsService,
    private readonly refundsService: RefundsService,
    // HTL-23: the reservation's review on its details.
    private readonly hotelBookingsService: HotelBookingsService,
    // ACC-12: registers the account-deactivation handler.
    private readonly usersService: UsersService,
  ) {}

  // PAY-01: payments reaches hotel reservations through this handler; this module imports
  // PaymentsModule, never the other way round (ARCHITECTURE.md §5).
  onModuleInit(): void {
    this.paymentsService.registerBookingHandler(BookingType.HOTEL, this);
    // ACC-12: users reaches hotel reservations through this handler (this module imports
    // users, never the other way round).
    this.usersService.registerDeactivationHandler('hotelReservations', {
      countUpcomingConfirmed: (userId, now, session) =>
        this.countUpcomingConfirmed(userId, now, session),
      expirePending: (userId, _now, session) =>
        this.expirePendingForUser(userId, session),
      afterExpired: async (ids) => {
        for (const id of ids) await this.afterExpiry(id);
      },
    });
  }

  // ---------- PAY-01 (PaymentBookingHandler) ----------

  // The caller's own reservation, payable now: PENDING_PAYMENT, inside its hold, and (PAY-02:
  // "Payment is blocked until accepted") the hotel's policies accepted. The amount is the
  // reservation's price snapshot.
  async getPayable(
    bookingId: string,
    userId: string,
    now: Date,
  ): Promise<PayableBooking> {
    if (!isValidObjectId(bookingId)) throw reservationNotFound();
    const reservation = await this.reservationModel
      .findOne({ _id: bookingId, userId: new Types.ObjectId(userId) })
      .lean<StoredReservation>()
      .exec();
    if (!reservation) throw reservationNotFound();
    if (reservation.status === BookingStatus.EXPIRED) throw holdExpired();
    if (reservation.status !== BookingStatus.PENDING_PAYMENT) {
      throw notPendingPayment(reservation.status);
    }
    if (reservation.holdExpiresAt <= now) throw holdExpired();
    if (!reservation.policyAcceptedAt) throw policiesNotAccepted();
    return {
      amountMinor: reservation.priceSnapshot.totalMinor,
      currency: reservation.priceSnapshot.currency,
      holdExpiresAt: reservation.holdExpiresAt,
      latestPaymentId: reservation.latestPaymentId ?? null,
    };
  }

  // Compare-and-set on latestPaymentId, only while the reservation is payable.
  async claimPayment(
    bookingId: string,
    expectedLatestPaymentId: Types.ObjectId | null,
    newPaymentId: Types.ObjectId,
    now: Date,
  ): Promise<boolean> {
    const result = await this.reservationModel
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

  // Mirrors the latest payment's status on the reservation.
  async syncPaymentStatus(
    bookingId: string,
    paymentId: Types.ObjectId,
    status: PaymentStatus,
  ): Promise<void> {
    await this.reservationModel
      .updateOne(
        { _id: bookingId, latestPaymentId: paymentId },
        { $set: { paymentStatus: status } },
      )
      .exec();
  }

  // PAY-02: "show the provider's policies (hotel: cancellation policy and check-in/check-out
  // times)". The caller's own reservation (ACC-11); its hold is expired first if it has ended.
  // The policies are the ones snapshotted when the rooms were held, so a later change by the
  // moderator never alters what this reservation is shown or accepts. A reservation from before
  // snapshots existed falls back to the hotel's current policies.
  async getPolicies(
    bookingId: string,
    userId: string,
  ): Promise<HotelPoliciesView> {
    if (!isValidObjectId(bookingId)) throw reservationNotFound();
    const owned = { _id: bookingId, userId: new Types.ObjectId(userId) };
    if (!(await this.reservationModel.exists(owned).exec())) {
      throw reservationNotFound();
    }
    await this.expireBooking(bookingId);
    const reservation = await this.reservationModel
      .findOne(owned)
      .lean<StoredReservation>()
      .exec();
    if (!reservation) throw reservationNotFound();

    const hotelId = reservation.hotelId.toString();
    let policies = reservation.policySnapshot ?? null;
    let name: string | null;
    if (policies) {
      name =
        (await this.hotelsService.findNamesByIds([hotelId])).get(hotelId) ??
        null;
    } else {
      const current = await this.hotelsService.findHotelForBooking(hotelId);
      if (!current) throw hotelNotFound();
      name = current.name;
      policies = {
        cancellationPolicy: current.cancellationPolicy,
        houseRules: current.houseRules,
        checkInTime: current.checkInTime,
        checkOutTime: current.checkOutTime,
        timeZone: current.timeZone,
      };
    }

    // flatFeeMinor is part of the refund, so the traveler accepting the policy (PAY-02) must see it.
    const tiers = (policies.cancellationPolicy?.tiers ?? []).map((tier) => ({
      daysBeforeCheckIn: tier.minHoursBefore / 24,
      refundPercent: tier.refundPercent,
      flatFeeMinor: tier.flatFeeMinor ?? 0,
    }));
    return {
      bookingType: 'HOTEL',
      bookingId: reservation._id.toString(),
      status: reservation.status,
      holdExpiresAt: reservation.holdExpiresAt,
      accepted: reservation.policyAcceptedAt != null,
      policyAcceptedAt: reservation.policyAcceptedAt ?? null,
      hotel: {
        id: hotelId,
        name,
        checkInTime: policies.checkInTime,
        checkOutTime: policies.checkOutTime,
        timeZone: policies.timeZone,
        houseRules: policies.houseRules ?? null,
        cancellation: {
          refundable:
            (policies.cancellationPolicy?.refundable ?? false) &&
            tiers.length > 0,
          tiers,
        },
      },
    };
  }

  // PAY-02: the acceptance checkbox, stored with its timestamp. One conditional update: only the
  // caller's own reservation, only while it is Pending Payment inside its hold, only if not
  // accepted yet; accepting again keeps the first timestamp. The status never changes here: a
  // reservation is confirmed only after Stripe verified its payment (HTL-17).
  async acceptPolicies(
    bookingId: string,
    userId: string,
    now: Date,
  ): Promise<HotelPoliciesView> {
    if (!isValidObjectId(bookingId)) throw reservationNotFound();
    const owned = { _id: bookingId, userId: new Types.ObjectId(userId) };
    if (!(await this.reservationModel.exists(owned).exec())) {
      throw reservationNotFound();
    }
    await this.expireBooking(bookingId, now);
    await this.reservationModel
      .updateOne(
        { ...owned, ...pendingAndUnexpired(now), policyAcceptedAt: null },
        { $set: { policyAcceptedAt: now } },
      )
      .exec();

    const after = await this.reservationModel
      .findOne(owned)
      .select({ status: 1, policyAcceptedAt: 1 })
      .lean<{ status: BookingStatus; policyAcceptedAt?: Date | null }>()
      .exec();
    if (!after) throw reservationNotFound();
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
    const reservation = await this.reservationModel
      .findById(bookingId)
      .select({ status: 1, bookingReference: 1 })
      .lean<{ status: BookingStatus; bookingReference?: string | null }>()
      .exec();
    return reservation
      ? {
          status: reservation.status,
          bookingReference: reservation.bookingReference ?? null,
        }
      : null;
  }

  // ---------- HTL-17: confirmation ----------

  // HTL-17: "After successful payment, the system shall set the reservation (all its rooms) to
  // Confirmed, generate a unique booking reference, show a confirmation page and send an in-app
  // notification with the reservation details." Called by payments only after Stripe verified
  // the payment. One transaction: PENDING_PAYMENT -> CONFIRMED (GEN-11) with a new reference,
  // conditional on the reservation still being Pending Payment with this payment as its latest;
  // then every HELD night of every room becomes BOOKED, which must be all rooms x nights, else
  // the whole confirmation aborts. Only a payment that succeeded within the hold is confirmed.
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
            const reservation = await this.reservationModel
              .findById(bookingId)
              .session(session)
              .lean<StoredReservation>()
              .exec();
            if (!reservation) return { outcome: 'NOT_CONFIRMABLE' as const };
            const isLatest =
              reservation.latestPaymentId?.equals(paymentId) ?? false;
            // This payment already confirmed it: also once it is cancelled (PAY-03), so a
            // re-sent success is never mistaken for a late one and refunded in full past
            // the cancellation tiers.
            if (
              isLatest &&
              (reservation.confirmedAt != null ||
                reservation.status === BookingStatus.CONFIRMED ||
                reservation.status === BookingStatus.COMPLETED)
            ) {
              return { outcome: 'ALREADY_CONFIRMED' as const };
            }
            if (
              !isLatest ||
              reservation.status !== BookingStatus.PENDING_PAYMENT ||
              succeededAt.getTime() > reservation.holdExpiresAt.getTime()
            ) {
              return { outcome: 'NOT_CONFIRMABLE' as const };
            }

            const confirmed = await this.reservationModel
              .findOneAndUpdate(
                {
                  _id: reservation._id,
                  status: BookingStatus.PENDING_PAYMENT,
                  latestPaymentId: paymentId,
                },
                {
                  $set: {
                    status: BookingStatus.CONFIRMED,
                    bookingReference: generateBookingReference(),
                    confirmedAt: new Date(),
                    paymentStatus: PaymentStatus.SUCCEEDED,
                  },
                },
                { session, returnDocument: 'after' },
              )
              .lean<StoredReservation>()
              .exec();
            if (!confirmed) return { outcome: 'NOT_CONFIRMABLE' as const };

            const booked = await this.hotelsService.bookHeldNights(
              confirmed._id,
              session,
            );
            if (booked !== confirmed.rooms.length * confirmed.nightCount) {
              throw new Error(
                `Hotel reservation ${bookingId} holds ${booked} of its ${confirmed.rooms.length * confirmed.nightCount} nights; it cannot be confirmed`,
              );
            }
            return { outcome: 'CONFIRMED' as const, reservation: confirmed };
          },
        );
        if (result.outcome === 'CONFIRMED') {
          await this.notifyConfirmed(result.reservation);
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

  // HTL-17: "send an in-app notification with the reservation details". After the commit; a
  // failure is logged and never undoes the confirmation.
  private async notifyConfirmed(reservation: StoredReservation): Promise<void> {
    try {
      const names = await this.hotelsService.findNamesByIds([
        reservation.hotelId.toString(),
      ]);
      const hotelName =
        names.get(reservation.hotelId.toString()) ?? 'the hotel';
      const rooms = reservation.rooms
        .map((room) => `${room.roomNumber} (${room.roomType})`)
        .join(', ');
      const nights = reservation.nightCount;
      const guests = reservation.guestCount;
      await this.notificationsService.notify(reservation.userId, {
        type: NotificationType.BOOKING_CONFIRMED,
        title: `Hotel reservation confirmed: ${reservation.bookingReference}`,
        message:
          `Your reservation at ${hotelName} is confirmed. Booking reference ${reservation.bookingReference}. ` +
          `Check-in ${reservation.checkInDate}, check-out ${reservation.checkOutDate} (${nights} night${nights === 1 ? '' : 's'}). ` +
          `Room${reservation.rooms.length === 1 ? '' : 's'}: ${rooms}; ${guests} guest${guests === 1 ? '' : 's'}. ` +
          `Total paid: ${(reservation.priceSnapshot.totalMinor / 100).toFixed(2)} ${reservation.priceSnapshot.currency}.`,
        payload: {
          bookingType: BookingType.HOTEL,
          bookingId: reservation._id.toString(),
        },
      });
    } catch (error) {
      this.logger.error(
        `Hotel reservation ${reservation._id.toString()} was confirmed, but its notification failed`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  // HTL-16 + HTL-18. Holds that have already ended but are not swept yet are expired first, so
  // only unexpired holds block the request. Then one transaction: claim the hotel as active (a
  // write, so a deactivation racing this conflicts with it, ACC-15), read the rooms, check each
  // room's guests, hold every night of every room with conditional updates (AVAILABLE only), and
  // create the Pending Payment reservation. Anything failing aborts all of it: nothing is held.
  async book(
    userId: string,
    dto: CreateHotelBookingDto,
  ): Promise<HotelReservationView> {
    const hotel = await this.hotelsService.findHotelForBooking(dto.hotelId);
    if (!hotel) throw hotelNotFound();
    if (dto.checkInDate < todayInZone(hotel.timeZone)) {
      throw fieldError('checkInDate', 'Check-in date cannot be in the past');
    }

    const nights = stayNights(dto);
    const roomIds = dto.rooms.map((room) => new Types.ObjectId(room.roomId));
    await this.expireEndedHolds(roomIds, nights);

    let created: StoredReservation;
    try {
      created = await withTransaction(this.connection, async (session) => {
        const now = new Date();
        if (
          !(await this.hotelsService.claimActiveHotel(dto.hotelId, session))
        ) {
          throw hotelNotFound();
        }

        const found = new Map(
          (
            await this.hotelsService.findRoomsForBooking(
              hotel.id,
              roomIds,
              session,
            )
          ).map((room) => [room.id.toString(), room]),
        );
        const rooms = dto.rooms.map((requested, index) => {
          const room = found.get(requested.roomId);
          if (!room) throw roomNotFound(`rooms.${index}.roomId`);
          return { requested, room, index };
        });
        for (const { room } of rooms) {
          if (!room.bookable) throw roomsUnavailable();
        }
        for (const { requested, room, index } of rooms) {
          const guests = requested.adults + (requested.childAges ?? []).length;
          if (guests < 1) {
            throw fieldError(
              `rooms.${index}`,
              'Each room needs at least one guest',
            );
          }
          if (guests > room.maxOccupancy) {
            throw fieldError(
              `rooms.${index}`,
              `Room ${room.roomNumber} holds at most ${room.maxOccupancy} guest(s)`,
            );
          }
        }

        const reservationId = new Types.ObjectId();
        const holdExpiresAt = new Date(
          now.getTime() + HOTEL_HOLD_MINUTES * MS_PER_MINUTE,
        );
        const held = await this.hotelsService.holdRoomNights(
          rooms.map(({ room }) => ({
            roomId: room.id,
            priceMinor: room.basePriceMinor,
          })),
          nights,
          reservationId,
          holdExpiresAt,
          session,
        );
        if (held !== rooms.length * nights.length) throw roomsUnavailable();

        const [reservation] = await this.reservationModel.create(
          [
            this.toDocument(
              reservationId,
              userId,
              dto,
              nights,
              rooms,
              holdExpiresAt,
              hotel,
            ),
          ],
          { session },
        );
        return reservation.toObject() as unknown as StoredReservation;
      });
    } catch (error) {
      if (isTransientTransactionError(error)) throw reservationBusy();
      throw error;
    }
    return toView(created, hotel.name);
  }

  // The user's own reservation (ACC-11: anyone else gets the same 404 as a missing one). A
  // Pending Payment reservation whose hold has passed is expired first, so it is never shown as
  // payable.
  async getForUser(userId: string, id: string): Promise<HotelReservationView> {
    if (!isValidObjectId(id)) throw reservationNotFound();
    return this.getView({ _id: id, userId: new Types.ObjectId(userId) });
  }

  // ACC-11 / ACC-17: an admin may open any reservation, read only (the same view its owner
  // sees). An unknown or malformed id is the same 404.
  async getForAdmin(id: string): Promise<HotelReservationView> {
    if (!isValidObjectId(id)) throw reservationNotFound();
    return this.getView({ _id: id });
  }

  // The reservation matching `filter` (its id, plus its owner unless an admin reads it).
  // Matched before anything else, so nobody else can trigger the expiry below.
  private async getView(filter: {
    _id: string;
    userId?: Types.ObjectId;
  }): Promise<HotelReservationView> {
    if (!(await this.reservationModel.exists(filter).exec())) {
      throw reservationNotFound();
    }

    await this.expireBooking(filter._id);
    const reservation = await this.reservationModel
      .findOne(filter)
      .lean<StoredReservation>()
      .exec();
    if (!reservation) throw reservationNotFound();
    const names = await this.hotelsService.findNamesByIds([
      reservation.hotelId.toString(),
    ]);
    return toView(
      reservation,
      names.get(reservation.hotelId.toString()) ?? null,
      await this.refundsService.getForBooking(
        BookingType.HOTEL,
        reservation._id,
      ),
      await this.hotelBookingsService.findReviewForBooking(reservation._id),
    );
  }

  // ---------- HTL-21: the guest cancels their reservation ----------

  // HTL-21: "after viewing the refund computed from the hotel's tiers (HTL-10) on the full
  // total". The owner's reservation (anyone else's -> 404, ACC-11) with what cancelling now would
  // refund, or why it can't be cancelled. Read only.
  async getCancellationQuote(
    userId: string,
    id: string,
    now = new Date(),
  ): Promise<HotelCancellationQuote> {
    if (!isValidObjectId(id)) throw reservationNotFound();
    const reservation = await this.reservationModel
      .findOne({ _id: id, userId: new Types.ObjectId(userId) })
      .lean<StoredReservation>()
      .exec();
    if (!reservation) throw reservationNotFound();
    const { policies, hotelName } =
      await this.cancellationPolicies(reservation);
    return quoteHotelCancellation(reservation, policies, hotelName, now).quote;
  }

  // HTL-21: "cancel their own Confirmed reservation as a whole before the check-in date ... The
  // reservation becomes Cancelled, all its rooms are released for those dates and a refund is
  // created (PAY-03). Partial cancellation is not supported." One transaction that re-reads the
  // reservation, so two cancels at once are serialized (the loser is retried and sees the
  // winner's result):
  //   - the quote is recomputed; it must still be cancellable and equal what the guest saw
  //     (expectedRefundMinor), or nothing changes (409 REFUND_CHANGED with the new quote);
  //   - CONFIRMED -> CANCELLED (GEN-11, cancelledBy USER, refundDueMinor), every room's nights
  //     released, and the refund recorded (PAY-03; a refund of 0 records none).
  // After the commit the refund is sent to Stripe and the guest is notified (GEN-01).
  async cancelByUser(
    userId: string,
    id: string,
    expectedRefundMinor: number,
    now = new Date(),
  ): Promise<HotelReservationView> {
    if (!canTransition(BookingStatus.CONFIRMED, BookingStatus.CANCELLED)) {
      throw new Error('GEN-11 no longer allows CONFIRMED -> CANCELLED');
    }
    if (!isValidObjectId(id)) throw reservationNotFound();
    const owned = { _id: id, userId: new Types.ObjectId(userId) };
    if (!(await this.reservationModel.exists(owned).exec())) {
      throw reservationNotFound();
    }

    const cancelled = await withTransaction(
      this.connection,
      async (session) => {
        const reservation = await this.reservationModel
          .findOne(owned)
          .session(session)
          .lean<StoredReservation>()
          .exec();
        if (!reservation) throw reservationNotFound();
        const { policies, hotelName } =
          await this.cancellationPolicies(reservation);
        const { quote, refund } = quoteHotelCancellation(
          reservation,
          policies,
          hotelName,
          now,
        );
        if (quote.reason) {
          throw cancellationBlocked(quote.reason, reservation.status);
        }
        if (quote.refundMinor !== expectedRefundMinor) {
          throw refundChanged(quote);
        }

        const updated = await this.reservationModel
          .updateOne(
            { _id: reservation._id, status: BookingStatus.CONFIRMED },
            {
              $set: {
                status: BookingStatus.CANCELLED,
                cancelledAt: now,
                cancelledBy: HotelCancelledBy.USER,
                cancellationReason: null,
                refundDueMinor: quote.refundMinor,
              },
            },
            { session },
          )
          .exec();
        if (updated.modifiedCount !== 1) {
          throw cancellationBlocked('NOT_CONFIRMED', reservation.status);
        }
        // HTL-21: "all its rooms are released for those dates".
        const released = await this.hotelsService.releaseBookedNights(
          reservation._id,
          session,
        );
        // PAY-03: the tier refund on the full total. A refund of 0 records nothing.
        const refundId =
          quote.refundMinor > 0 && refund.matchedTierMinHours !== null
            ? await this.refundsService.recordRefund(
                {
                  bookingType: BookingType.HOTEL,
                  bookingId: reservation._id,
                  amountMinor: quote.refundMinor,
                  reason: RefundReason.USER_CANCELLATION,
                  appliedPolicy: {
                    policyVersion: refund.policyVersion ?? 0,
                    hoursBefore: refund.hoursBefore,
                    matchedTierMinHours: refund.matchedTierMinHours,
                    refundPercent: refund.refundPercent,
                    flatFeeMinor: refund.flatFeeMinor,
                  },
                },
                session,
              )
            : null;
        return {
          reservation,
          hotelName,
          released,
          refundMinor: quote.refundMinor,
          refundId,
        };
      },
    );

    const expectedNights =
      cancelled.reservation.rooms.length * cancelled.reservation.nightCount;
    if (cancelled.released !== expectedNights) {
      // Never blocks the guest's cancellation: the inventory needs a look, nothing else.
      this.logger.warn(
        `Hotel reservation ${id} was cancelled and released ${cancelled.released} of its ${expectedNights} booked nights`,
      );
    }
    if (cancelled.refundId) {
      try {
        await this.refundsService.submitRefund(cancelled.refundId);
      } catch (error) {
        // Recorded in the cancellation's transaction: the refund sweep sends it.
        this.logger.error(
          `Hotel reservation ${id} was cancelled, but its refund could not be sent yet`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    await this.notifyCancelledByUser(
      cancelled.reservation,
      cancelled.hotelName,
      cancelled.refundMinor,
    );
    return this.getForUser(userId, id);
  }

  // HTL-21: the policies the cancellation is judged by (PAY-02: the snapshot taken at the hold;
  // a reservation made before snapshots existed uses the hotel's current ones, as GET policies
  // shows them; a hotel that can no longer be read gives no refund), and the hotel's name.
  private async cancellationPolicies(reservation: StoredReservation): Promise<{
    policies: HotelCancellationPolicies;
    hotelName: string | null;
  }> {
    const hotelId = reservation.hotelId.toString();
    const snapshot = reservation.policySnapshot;
    if (snapshot) {
      const names = await this.hotelsService.findNamesByIds([hotelId]);
      return {
        policies: {
          cancellationPolicy: snapshot.cancellationPolicy ?? null,
          checkInTime: snapshot.checkInTime,
          timeZone: snapshot.timeZone,
        },
        hotelName: names.get(hotelId) ?? null,
      };
    }
    const current = await this.hotelsService.findHotelForBooking(hotelId);
    return {
      policies: {
        cancellationPolicy: current?.cancellationPolicy ?? null,
        checkInTime: current?.checkInTime ?? '00:00',
        timeZone: current?.timeZone ?? 'UTC',
      },
      hotelName: current?.name ?? null,
    };
  }

  // GEN-01: "cancellation" (also emailed, GEN-01b), sent even when nothing is refunded; a refund
  // sends its own REFUND_ISSUED. Best effort: never undoes the cancellation.
  private async notifyCancelledByUser(
    reservation: StoredReservation,
    hotelName: string | null,
    refundMinor: number,
  ): Promise<void> {
    const { currency } = reservation.priceSnapshot;
    const refund =
      refundMinor > 0
        ? `A refund of ${(refundMinor / 100).toFixed(2)} ${currency} is on its way to your card.`
        : "Under the hotel's cancellation policy, no refund is due.";
    try {
      await this.notificationsService.notify(reservation.userId, {
        type: NotificationType.BOOKING_CANCELLED,
        title: 'Reservation cancelled',
        message: `Your reservation ${reservation.bookingReference ?? ''} at ${hotelName ?? 'the hotel'} (check-in ${reservation.checkInDate}, check-out ${reservation.checkOutDate}) is cancelled. ${refund}`,
        payload: {
          bookingType: BookingType.HOTEL,
          bookingId: reservation._id.toString(),
        },
      });
    } catch (error) {
      this.logger.error(
        `Hotel reservation ${reservation._id.toString()} was cancelled, but its notification failed`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  // HTL-20: one group of the user's reservations (see groupQuery), one page at a time (GEN-05).
  // Read only: Pending Payment and Expired are never listed, so no hold needs expiring first.
  async listForUser(
    userId: string,
    {
      group,
      page,
      limit,
    }: { group: HotelBookingGroup; page: number; limit: number },
    now = new Date(),
  ): Promise<Paginated<HotelReservationSummary>> {
    const { filter, sort } = groupQuery(group, now);
    const query: QueryFilter<HotelBooking> = {
      userId: new Types.ObjectId(userId),
      ...filter,
    };

    const [rows, total] = await Promise.all([
      this.reservationModel
        .find(query)
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .select(SUMMARY_FIELDS)
        .lean<StoredSummary[]>()
        .exec(),
      this.reservationModel.countDocuments(query).exec(),
    ]);

    const names = await this.hotelsService.findNamesByIds([
      ...new Set(rows.map((row) => row.hotelId.toString())),
    ]);
    return {
      items: rows.map((row) =>
        toSummary(row, names.get(row.hotelId.toString()) ?? null),
      ),
      page,
      limit,
      total,
    };
  }

  // HTL-18: "If payment does not succeed within the hold, the reservation becomes Expired and
  // the rooms are released." One transaction: PENDING_PAYMENT -> EXPIRED, conditional on the
  // reservation still being Pending Payment with its hold passed; only if that matched are its
  // nights released, so a reservation is released at most once however many sweeps or requests
  // race. The PAY-01 hook (cancel the PaymentIntent) runs after the commit. Returns whether this
  // call expired it.
  async expireBooking(id: string, now = new Date()): Promise<boolean> {
    if (!canTransition(BookingStatus.PENDING_PAYMENT, BookingStatus.EXPIRED)) {
      throw new Error('GEN-11 no longer allows PENDING_PAYMENT -> EXPIRED');
    }
    const expired = await withTransaction(this.connection, (session) =>
      this.expireInSession({ _id: id, ...pendingAndExpired(now) }, session),
    );
    if (!expired) return false;
    await this.afterExpiry(expired._id.toString());
    return true;
  }

  // PENDING_PAYMENT -> EXPIRED for the reservation matching `filter`, conditional on it still
  // being Pending Payment, and only then its held nights released: released at most once.
  private async expireInSession(
    filter: QueryFilter<HotelBooking>,
    session: ClientSession,
  ): Promise<StoredReservation | null> {
    const reservation = await this.reservationModel
      .findOneAndUpdate(
        { ...filter, status: BookingStatus.PENDING_PAYMENT },
        { $set: { status: BookingStatus.EXPIRED } },
        { session },
      )
      .lean<StoredReservation>()
      .exec();
    if (!reservation) return null;
    await this.hotelsService.releaseHeldNights(reservation._id, session);
    return reservation;
  }

  // After an expiry commits: PAY-01 cancels the PaymentIntent. Best effort.
  private async afterExpiry(id: string): Promise<void> {
    try {
      await this.paymentsService.onBookingExpired(BookingType.HOTEL, id);
    } catch (error) {
      this.logger.error(
        `Hotel reservation ${id} expired, but the payment hook failed`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  // ---------- ACC-12: the guest deactivates their account ----------

  // "Deactivation is blocked while the user has upcoming Confirmed bookings": the HTL-20
  // Upcoming group (Confirmed, check-out today or later in the hotel's zone; a stay in
  // progress counts).
  countUpcomingConfirmed(
    userId: Types.ObjectId,
    now: Date,
    session: ClientSession,
  ): Promise<number> {
    return this.reservationModel
      .countDocuments({
        userId,
        ...groupQuery(HotelBookingGroup.UPCOMING, now).filter,
      })
      .session(session)
      .exec();
  }

  // A payment still in progress is cancelled with the account: every Pending Payment
  // reservation of the user expires (inside its hold or not) and its rooms are released, in the
  // deactivation's transaction. A payment that still succeeds finds it Expired and is refunded
  // in full (NOT_CONFIRMABLE). Returns the ids it expired.
  async expirePendingForUser(
    userId: Types.ObjectId,
    session: ClientSession,
  ): Promise<string[]> {
    const pending = await this.reservationModel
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

  // HTL-18: expires every Pending Payment reservation whose hold has passed, each in its own
  // transaction, so one failure does not stop the others. Returns how many it expired.
  async sweepExpiredBookings(now = new Date()): Promise<number> {
    const due = await this.reservationModel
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
          `Hotel reservation ${_id.toString()} could not be expired; it stays Pending Payment and is retried on the next sweep`,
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
    await this.sweepExpiredBookings();
  }

  // GEN-11 / SCHEMA §7.1: Confirmed -> Completed once the stay has ended: the check-out date at
  // the hotel's check-out time, in the hotel's time zone (both snapshotted at the hold), has
  // passed. Each reservation is one conditional update on the from-status, so a reservation
  // cancelled meanwhile is never completed, and parallel sweeps complete it (and notify) once.
  // Its owner then gets an in-app REVIEW_ELIGIBLE notification (HTL-23). Returns how many it
  // completed.
  async completeFinishedStays(now = new Date()): Promise<number> {
    if (!canTransition(BookingStatus.CONFIRMED, BookingStatus.COMPLETED)) {
      throw new Error('GEN-11 no longer allows CONFIRMED -> COMPLETED');
    }
    // Every zone's today is at most one day after today in UTC (UTC+14), so this bound keeps
    // every stay that may have ended and uses the { status, checkOutDate } index.
    const latestCheckOut = shiftDate(now.toISOString().slice(0, 10), 1);
    const candidates = await this.reservationModel
      .find({
        status: BookingStatus.CONFIRMED,
        checkOutDate: { $lte: latestCheckOut },
      })
      .select({
        userId: 1,
        hotelId: 1,
        bookingReference: 1,
        checkOutDate: 1,
        'policySnapshot.checkOutTime': 1,
        'policySnapshot.timeZone': 1,
      })
      .lean<StoredStayEnd[]>()
      .exec();
    const ended = candidates.filter(
      (stay) => stayEndsAt(stay).getTime() <= now.getTime(),
    );

    const completed: StoredStayEnd[] = [];
    for (const stay of ended) {
      try {
        const result = await this.reservationModel
          .updateOne(
            { _id: stay._id, status: BookingStatus.CONFIRMED },
            { $set: { status: BookingStatus.COMPLETED, completedAt: now } },
          )
          .exec();
        if (result.modifiedCount === 1) completed.push(stay);
      } catch (error) {
        this.logger.error(
          `Hotel reservation ${stay._id.toString()} could not be completed; it stays Confirmed and is retried on the next sweep`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }

    if (completed.length > 0) await this.notifyReviewEligible(completed);
    return completed.length;
  }

  // COMPLETION_SWEEP_CRON (every 15 minutes). Only scheduled when ScheduleModule is registered,
  // which AppModule skips in tests; tests call completeFinishedStays directly.
  @Cron(COMPLETION_SWEEP_CRON)
  async runCompletionSweep(): Promise<void> {
    try {
      await this.completeFinishedStays();
    } catch (error) {
      this.logger.error(
        'Hotel reservations could not be completed; they stay Confirmed and are retried on the next sweep',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  // HTL-23: the stay can now be reviewed. In-app only (not emailed); best effort, so a failure
  // never undoes the completion.
  private async notifyReviewEligible(stays: StoredStayEnd[]): Promise<void> {
    let names = new Map<string, string>();
    try {
      names = await this.hotelsService.findNamesByIds(
        stays.map((stay) => stay.hotelId.toString()),
      );
    } catch (error) {
      this.logger.error(
        'Hotel names for the review notifications could not be read',
        error instanceof Error ? error.stack : String(error),
      );
    }
    for (const stay of stays) {
      try {
        const hotelName = names.get(stay.hotelId.toString()) ?? 'the hotel';
        await this.notificationsService.notify(stay.userId, {
          type: NotificationType.REVIEW_ELIGIBLE,
          title: `How was your stay at ${hotelName}?`,
          message: `Your stay at ${hotelName} (booking reference ${stay.bookingReference ?? '-'}) has ended. You can now rate it and leave a review.`,
          payload: {
            bookingType: BookingType.HOTEL,
            bookingId: stay._id.toString(),
          },
        });
      } catch (error) {
        this.logger.error(
          `Hotel reservation ${stay._id.toString()} was completed, but its review notification failed`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }

  // HTL-18: holds on these nights that have ended but are not swept yet are expired now, so
  // they release their nights before this request holds them. A failure only means those nights
  // stay held, and the request is then rejected with ROOMS_UNAVAILABLE.
  private async expireEndedHolds(
    roomIds: Types.ObjectId[],
    nights: string[],
  ): Promise<void> {
    const now = new Date();
    const ended = await this.hotelsService.findEndedHoldBookingIds(
      roomIds,
      nights,
      now,
    );
    for (const id of ended) {
      try {
        await this.expireBooking(id.toString(), now);
      } catch (error) {
        this.logger.error(
          `Hotel reservation ${id.toString()} could not be expired before a new hold`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }

  private toDocument(
    reservationId: Types.ObjectId,
    userId: string,
    dto: CreateHotelBookingDto,
    nights: string[],
    rooms: {
      requested: CreateHotelBookingDto['rooms'][number];
      room: RoomForBooking;
    }[],
    holdExpiresAt: Date,
    hotel: HotelForBooking,
  ) {
    const currencies = new Set(rooms.map(({ room }) => room.currency));
    if (currencies.size !== 1) {
      throw new Error('A reservation cannot mix currencies');
    }
    const bookedRooms = rooms.map(({ requested, room }) => ({
      roomId: room.id,
      roomNumber: room.roomNumber,
      roomType: room.roomType,
      maxOccupancy: room.maxOccupancy,
      adults: requested.adults,
      childAges: requested.childAges ?? [],
      pricePerNightMinor: room.basePriceMinor,
      ...priceRoom(nights, room.basePriceMinor),
    }));
    return {
      _id: reservationId,
      userId: new Types.ObjectId(userId),
      hotelId: new Types.ObjectId(dto.hotelId),
      rooms: bookedRooms,
      checkInDate: dto.checkInDate,
      checkOutDate: dto.checkOutDate,
      nightCount: nights.length,
      guestCount: bookedRooms.reduce(
        (sum, room) => sum + room.adults + room.childAges.length,
        0,
      ),
      status: BookingStatus.PENDING_PAYMENT,
      holdExpiresAt,
      // PAY-02: the policies the guest is shown and accepts before paying, as they are now;
      // a later change by the moderator never alters them (HTL-10, HTL-21).
      policySnapshot: {
        cancellationPolicy: hotel.cancellationPolicy,
        ...(hotel.houseRules !== null && { houseRules: hotel.houseRules }),
        checkInTime: hotel.checkInTime,
        checkOutTime: hotel.checkOutTime,
        timeZone: hotel.timeZone,
      },
      priceSnapshot: {
        currency: [...currencies][0],
        totalMinor: bookedRooms.reduce(
          (sum, room) => sum + room.subtotalMinor,
          0,
        ),
      },
    };
  }
}
