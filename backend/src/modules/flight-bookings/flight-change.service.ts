import {
  ConflictException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import {
  ClientSession,
  Connection,
  Model,
  Types,
  isValidObjectId,
} from 'mongoose';

import { withTransaction } from '../../common/database/with-transaction';
import { BookingStatus, PaymentStatus } from '../../common/enums/shared.enums';
import { FlightsService } from '../flights/flights.service';
import { toLocalFlightTime } from '../flights/utils/flight-time.util';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import type {
  BookingPoliciesView,
  ConfirmOutcome,
  PayableBooking,
  PaymentBookingHandler,
} from '../payments/payment-booking-handler';
import { BookingType, RefundReason } from '../payments/payments.enums';
import { PaymentsService } from '../payments/payments.service';
import { RefundsService } from '../payments/refunds.service';
import { toChangeView, toSegmentViews } from './booking-views';
import type { FlightChangeView } from './booking-views';
import { ChangeFlightDto } from './dto/change-flight.dto';
import { FlightChangeStatus, TripDirection } from './flight-bookings.enums';
import { FlightChangeHolds } from './flight-change-holds.service';
import type { StoredChange } from './flight-change-holds.service';
import { planFlightChange } from './flight-change-rules';
import type { FlightChangePlan } from './flight-change-rules';
import {
  FlightCheckoutService,
  isTransientTransactionError,
  toCancellationView,
} from './flight-checkout.service';
import type {
  BookingSummary,
  BookingView,
  StoredBooking,
} from './flight-checkout.service';
import { FlightBookingChange } from './schemas/flight-booking-change.schema';
import { FlightBooking } from './schemas/flight-booking.schema';
import { FlightSeatAssignment } from './schemas/flight-seat-assignment.schema';

// ---------- Views ----------

// FLT-27: what changing one flight of the booking to `flightId` would do, before confirming it
// (GET /api/flight-bookings/:id/change-flight). `policies` is the new airline's, shown only when
// the airline changes (PAY-02: accepted with the change).
export interface FlightChangeQuote {
  bookingId: string;
  direction: TripDirection;
  from: BookingSummary['segments'][number];
  to: BookingSummary['segments'][number] & { seatsAvailable: number };
  oldLegMinor: number;
  newLegMinor: number;
  // > 0: paid via Stripe (POST /api/payments, bookingType FLIGHT_CHANGE); < 0: refunded.
  differenceMinor: number;
  newTotalMinor: number;
  currency: string;
  airlineChanged: boolean;
  policies: {
    airlineId: string;
    airlineName: string;
    cancellation: ReturnType<typeof toCancellationView>;
    baggage: {
      extraBagPriceMinor: number | null;
      maxExtraBagsPerPassenger: number;
    };
  } | null;
  // A change of this booking already waiting for payment; requesting another replaces it.
  pendingChange: FlightChangeView | null;
}

// PATCH /api/flight-bookings/:id/change-flight: the change, and the booking as it is now (already
// changed, unless the change waits for payment).
export interface FlightChangeResult {
  change: FlightChangeView;
  booking: BookingView;
}

// ---------- Errors ----------

const bookingNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Booking not found',
  });

const changeNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Flight change not found',
  });

const flightNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Flight not found',
  });

const notEnoughSeats = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'INSUFFICIENT_INVENTORY',
    message: 'Not enough seats are available on this flight',
  });

// The fare difference now differs from the one the traveler saw and confirmed (the fare or the
// extra-bag price changed in between). Nothing was changed; the new quote is in details.
const priceChanged = (quote: FlightChangeQuote) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'PRICE_CHANGED',
    message:
      'The fare difference has changed since you viewed it; review the new amount and confirm again',
    details: { quote },
  });

// PAY-02: a new airline's policies are shown with the quote and must be accepted.
const policiesNotAccepted = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'POLICIES_NOT_ACCEPTED',
    message:
      'The new flight is with another airline: accept its policies (acceptPolicies: true) to change to it',
  });

// The booking changed between the read and the claim (cancelled, completed or changed again).
const bookingChanged = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'INVALID_STATE_TRANSITION',
    message: 'The booking changed meanwhile; review it and try again',
  });

const holdExpired = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'HOLD_EXPIRED',
    message:
      'The hold on this flight change has ended; request the change again',
  });

const alreadyApplied = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'INVALID_STATE_TRANSITION',
    message: 'This flight change is already paid and applied',
  });

const changeBusy = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'CONFLICT',
    message:
      'The flight is busy right now; nothing was changed. Please try again.',
  });

// What applying a change needs (a plan, or a stored change once its difference is paid).
interface ChangeToApply {
  direction: TripDirection;
  from: { flightId: Types.ObjectId; cabinId: Types.ObjectId };
  to: StoredChange['to'];
  seats: number;
  newPrice: StoredChange['newPrice'];
  newPolicySnapshots: StoredChange['newPolicySnapshots'];
}

// FLT-27: "The system shall allow a registered user to change a Confirmed flight booking's date or
// flight (same route and cabin), paying any fare difference via Stripe or receiving a refund of a
// lower fare, subject to seat availability."
//   - the same or a lower fare: applied at once in one transaction (a lower fare refunded);
//   - a higher fare: the new seats are held for 10 minutes (FLT-22) as a change waiting for
//     payment; the traveler pays the difference with PAY-01 (bookingType FLIGHT_CHANGE, whose
//     "booking" is the change), and the verified payment applies it (confirm below).
// The booking stays Confirmed throughout (GEN-11). Applying a change replaces the segment, the
// price and the policy snapshots, returns the old flight's confirmed seats (§4.2 Cancel confirmed
// n) and deletes the old flight's seat assignments (FLT-28, SCHEMA.md §5.8), all in one
// transaction that is conditional on the booking still being Confirmed on the old flight.
@Injectable()
export class FlightChangeService
  implements OnModuleInit, PaymentBookingHandler
{
  private readonly logger = new Logger(FlightChangeService.name);

  constructor(
    @InjectModel(FlightBooking.name)
    private readonly bookingModel: Model<FlightBooking>,
    @InjectModel(FlightBookingChange.name)
    private readonly changeModel: Model<FlightBookingChange>,
    @InjectModel(FlightSeatAssignment.name)
    private readonly seatAssignmentModel: Model<FlightSeatAssignment>,
    @InjectConnection() private readonly connection: Connection,
    private readonly flightsService: FlightsService,
    private readonly notificationsService: NotificationsService,
    private readonly paymentsService: PaymentsService,
    private readonly refundsService: RefundsService,
    private readonly checkout: FlightCheckoutService,
    private readonly holds: FlightChangeHolds,
  ) {}

  // PAY-01: payments reaches flight changes through this handler (as FlightCheckoutService for
  // bookings); this module imports PaymentsModule, never the other way round.
  onModuleInit(): void {
    this.paymentsService.registerBookingHandler(
      BookingType.FLIGHT_CHANGE,
      this,
    );
  }

  // ---------- GET /api/flight-bookings/:id/change-flight ----------

  // The owner's booking only (anyone else's -> 404, ACC-11). Read only, apart from releasing a
  // change whose hold has ended. The same checks as the change itself, plus whether the seats
  // are there now (the user's own pending hold on that cabin counts as theirs).
  async quote(
    userId: string,
    id: string,
    direction: TripDirection,
    flightId: string,
    now = new Date(),
  ): Promise<FlightChangeQuote> {
    if (!isValidObjectId(id)) throw bookingNotFound();
    const owned = { _id: id, userId: new Types.ObjectId(userId) };
    if (!(await this.bookingModel.exists(owned).exec())) {
      throw bookingNotFound();
    }
    await this.holds.expireDue(now, id);
    const booking = await this.bookingModel
      .findOne(owned)
      .lean<StoredBooking>()
      .exec();
    if (!booking) throw bookingNotFound();
    const plan = await this.plan(booking, direction, flightId, now);
    const pending = await this.holds.findPending(booking._id);
    const quote = this.toQuote(booking, plan, pending);
    if (quote.to.seatsAvailable < plan.seats) throw notEnoughSeats();
    return quote;
  }

  // ---------- PATCH /api/flight-bookings/:id/change-flight ----------

  // One transaction, re-reading the booking and the flights:
  //   1. the plan is recomputed; its difference must equal what the user confirmed
  //      (expectedDifferenceMinor, else 409 PRICE_CHANGED) and a new airline's policies must be
  //      accepted (else 409 POLICIES_NOT_ACCEPTED);
  //   2. the booking is claimed with a real write, conditional on still being Confirmed on the
  //      old flight, so a cancellation, the FLT-06 settlement, a payment applying an earlier change
  //      or a parallel change is serialized with this one;
  //   3. the new airline is claimed active (ACC-15), a change still waiting for payment is
  //      released (this one replaces it), and the seats are reserved on the new flight (§4.2
  //      Reserve n: only if enough remain);
  //   4. a higher fare: the change is stored waiting for payment, holding the seats. Otherwise the
  //      seats are confirmed, the change applied and stored APPLIED, and a lower fare's
  //      difference recorded as a refund from the booking's payments (PAY-03).
  // After the commit: the refund goes to Stripe, the replaced change's PaymentIntent is cancelled,
  // and an applied change is notified.
  async change(
    userId: string,
    id: string,
    dto: ChangeFlightDto,
    now = new Date(),
  ): Promise<FlightChangeResult> {
    if (!isValidObjectId(id)) throw bookingNotFound();
    let outcome: {
      changeId: Types.ObjectId;
      bookingId: Types.ObjectId;
      applied: boolean;
      replaced: StoredChange[];
      refundIds: Types.ObjectId[];
    };
    try {
      outcome = await withTransaction(this.connection, async (session) => {
        const booking = await this.bookingModel
          .findOne({ _id: id, userId: new Types.ObjectId(userId) })
          .session(session)
          .lean<StoredBooking>()
          .exec();
        if (!booking) throw bookingNotFound();
        const plan = await this.plan(
          booking,
          dto.direction,
          dto.flightId,
          now,
          session,
        );
        if (plan.differenceMinor !== dto.expectedDifferenceMinor) {
          const pending = await this.holds.findPending(booking._id, session);
          throw priceChanged(this.toQuote(booking, plan, pending));
        }
        if (plan.airlineChanged && dto.acceptPolicies !== true) {
          throw policiesNotAccepted();
        }

        const claimed = await this.bookingModel
          .updateOne(
            {
              _id: booking._id,
              status: BookingStatus.CONFIRMED,
              [`segments.${plan.segmentIndex}.flightId`]: plan.from.flightId,
            },
            { $set: { updatedAt: now } },
            { session },
          )
          .exec();
        if (claimed.matchedCount !== 1) throw bookingChanged();
        if (
          !(await this.flightsService.claimActiveAirline(
            plan.newFlight.airline.id,
            session,
          ))
        ) {
          throw flightNotFound();
        }
        const replaced = await this.holds.expireInSession(
          { bookingId: booking._id },
          now,
          session,
        );
        await this.flightsService.reserveSeats(
          plan.newFlight.id,
          plan.newCabin.id,
          plan.seats,
          now,
          session,
        );

        const changeId = new Types.ObjectId();
        const stored = {
          _id: changeId,
          userId: booking.userId,
          bookingId: booking._id,
          direction: plan.direction,
          from: { flightId: plan.from.flightId, cabinId: plan.from.cabinId },
          to: plan.to,
          seats: plan.seats,
          newPrice: plan.newPrice,
          // Stored as read from the booking and the airline (null policies are left out by
          // Mongoose), so the schema's stricter optional types do not apply here.
          newPolicySnapshots:
            plan.newPolicySnapshots as FlightBookingChange['newPolicySnapshots'],
          oldLegMinor: plan.oldLegMinor,
          newLegMinor: plan.newLegMinor,
          differenceMinor: plan.differenceMinor,
          currency: plan.newPrice.currency,
          policyAcceptedAt: plan.airlineChanged ? now : null,
        };
        if (plan.differenceMinor > 0) {
          await this.changeModel.create(
            [
              {
                ...stored,
                status: FlightChangeStatus.PENDING_PAYMENT,
                holdExpiresAt: plan.holdExpiresAt,
              },
            ],
            { session },
          );
          return {
            changeId,
            bookingId: booking._id,
            applied: false,
            replaced,
            refundIds: [],
          };
        }

        await this.flightsService.confirmSeats(
          plan.newFlight.id,
          plan.newCabin.id,
          plan.seats,
          session,
        );
        await this.applyInSession(booking, plan, session);
        await this.changeModel.create(
          [{ ...stored, status: FlightChangeStatus.APPLIED, appliedAt: now }],
          { session },
        );
        // "receiving a refund of a lower fare" (PAY-03), from the payments that paid for the
        // booking: its own, and earlier changes' fare differences.
        const refundIds =
          plan.differenceMinor < 0
            ? await this.refundsService.recordRefunds(
                {
                  bookingType: BookingType.FLIGHT,
                  bookingId: booking._id,
                  amountMinor: -plan.differenceMinor,
                  reason: RefundReason.FLIGHT_CHANGE,
                  appliedPolicy: null,
                  changeId,
                  extraPayers: await this.holds.paidChangePayers(
                    booking._id,
                    session,
                  ),
                },
                session,
              )
            : [];
        return {
          changeId,
          bookingId: booking._id,
          applied: true,
          replaced,
          refundIds,
        };
      });
    } catch (error) {
      if (isTransientTransactionError(error)) throw changeBusy();
      throw error;
    }

    await this.checkout.submitRefunds(outcome.bookingId, outcome.refundIds);
    await this.holds.afterExpired(outcome.replaced, null);
    const change = await this.changeModel
      .findById(outcome.changeId)
      .lean<StoredChange>()
      .exec();
    if (!change) throw changeNotFound();
    if (outcome.applied) await this.notifyChanged(change);
    return {
      change: toChangeView(change),
      booking: await this.checkout.getForUser(userId, id),
    };
  }

  // ---------- PAY-01 (PaymentBookingHandler for FLIGHT_CHANGE) ----------

  // The caller's own change, payable now: waiting for payment and inside its hold. The amount is
  // the fare difference, computed by the server when the change was requested.
  async getPayable(
    changeId: string,
    userId: string,
    now: Date,
  ): Promise<PayableBooking> {
    if (!isValidObjectId(changeId)) throw changeNotFound();
    const change = await this.changeModel
      .findOne({ _id: changeId, userId: new Types.ObjectId(userId) })
      .lean<StoredChange>()
      .exec();
    if (!change) throw changeNotFound();
    if (change.status === FlightChangeStatus.APPLIED) throw alreadyApplied();
    if (
      change.status !== FlightChangeStatus.PENDING_PAYMENT ||
      !change.holdExpiresAt ||
      change.holdExpiresAt <= now
    ) {
      throw holdExpired();
    }
    return {
      amountMinor: change.differenceMinor,
      currency: change.currency,
      holdExpiresAt: change.holdExpiresAt,
      latestPaymentId: change.latestPaymentId ?? null,
    };
  }

  // Compare-and-set on latestPaymentId, only while the change is payable (as for a booking).
  async claimPayment(
    changeId: string,
    expectedLatestPaymentId: Types.ObjectId | null,
    newPaymentId: Types.ObjectId,
    now: Date,
  ): Promise<boolean> {
    const result = await this.changeModel
      .updateOne(
        {
          _id: changeId,
          status: FlightChangeStatus.PENDING_PAYMENT,
          holdExpiresAt: { $gt: now },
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

  async syncPaymentStatus(
    changeId: string,
    paymentId: Types.ObjectId,
    status: PaymentStatus,
  ): Promise<void> {
    await this.changeModel
      .updateOne(
        { _id: changeId, latestPaymentId: paymentId },
        { $set: { paymentStatus: status } },
      )
      .exec();
  }

  // PAY-02 is answered by the change request itself (acceptPolicies); a change has no policies
  // route of its own (PaymentsService only routes FLIGHT and HOTEL there).
  getPolicies(): Promise<BookingPoliciesView> {
    return Promise.reject(changeNotFound());
  }

  acceptPolicies(): Promise<BookingPoliciesView> {
    return Promise.reject(changeNotFound());
  }

  // For GET /api/payments/:id: the change as a booking status (applied = CONFIRMED) and the
  // booking's reference.
  async getStatus(changeId: string): Promise<{
    status: BookingStatus;
    bookingReference: string | null;
  } | null> {
    if (!isValidObjectId(changeId)) return null;
    const change = await this.changeModel
      .findById(changeId)
      .select({ status: 1, bookingId: 1 })
      .lean<{ status: FlightChangeStatus; bookingId: Types.ObjectId }>()
      .exec();
    if (!change) return null;
    const booking = await this.bookingModel
      .findById(change.bookingId)
      .select({ bookingReference: 1 })
      .lean<{ bookingReference?: string | null }>()
      .exec();
    return {
      status:
        change.status === FlightChangeStatus.APPLIED
          ? BookingStatus.CONFIRMED
          : change.status === FlightChangeStatus.EXPIRED
            ? BookingStatus.EXPIRED
            : BookingStatus.PENDING_PAYMENT,
      bookingReference: booking?.bookingReference ?? null,
    };
  }

  // PAY-01: called by the webhook only after Stripe verified the payment of the difference. One
  // transaction:
  //   - this payment already applied it -> ALREADY_CONFIRMED (webhooks repeat);
  //   - another payment is the latest, or the change no longer waits for payment ->
  //     NOT_CONFIRMABLE (payments refunds it in full);
  //   - the success came after the hold, or the booking is no longer Confirmed on the old flight
  //     (cancelled, or changed by another way): the change is released now and NOT_CONFIRMABLE;
  //   - otherwise PENDING_PAYMENT -> APPLIED, the held seats confirmed (§4.2 Confirm n) and the
  //     change applied to the booking.
  async confirm(
    changeId: string,
    paymentId: Types.ObjectId,
    succeededAt: Date,
  ): Promise<ConfirmOutcome> {
    if (!isValidObjectId(changeId)) return 'NOT_CONFIRMABLE';
    const now = new Date();
    const result = await withTransaction(this.connection, async (session) => {
      const change = await this.changeModel
        .findById(changeId)
        .session(session)
        .lean<StoredChange>()
        .exec();
      if (!change) return { outcome: 'NOT_CONFIRMABLE' as const };
      const isLatest = change.latestPaymentId?.equals(paymentId) ?? false;
      if (isLatest && change.status === FlightChangeStatus.APPLIED) {
        return { outcome: 'ALREADY_CONFIRMED' as const };
      }
      if (!isLatest || change.status !== FlightChangeStatus.PENDING_PAYMENT) {
        return { outcome: 'NOT_CONFIRMABLE' as const };
      }

      const booking =
        change.holdExpiresAt &&
        succeededAt.getTime() <= change.holdExpiresAt.getTime()
          ? await this.bookingModel
              .findOne({
                _id: change.bookingId,
                status: BookingStatus.CONFIRMED,
                segments: {
                  $elemMatch: {
                    direction: change.direction,
                    flightId: change.from.flightId,
                  },
                },
              })
              .session(session)
              .lean<StoredBooking>()
              .exec()
          : null;
      if (!booking) {
        const released = await this.holds.expireInSession(
          { _id: change._id },
          now,
          session,
        );
        return { outcome: 'NOT_CONFIRMABLE' as const, released };
      }

      const applied = await this.changeModel
        .findOneAndUpdate(
          {
            _id: change._id,
            status: FlightChangeStatus.PENDING_PAYMENT,
            latestPaymentId: paymentId,
          },
          {
            $set: {
              status: FlightChangeStatus.APPLIED,
              appliedAt: now,
              paymentStatus: PaymentStatus.SUCCEEDED,
            },
          },
          { session, returnDocument: 'after' },
        )
        .lean<StoredChange>()
        .exec();
      if (!applied) return { outcome: 'NOT_CONFIRMABLE' as const };
      await this.flightsService.confirmSeats(
        change.to.flightId.toString(),
        change.to.cabinId.toString(),
        change.seats,
        session,
      );
      await this.applyInSession(booking, change, session);
      return { outcome: 'CONFIRMED' as const, change: applied };
    });

    if ('released' in result && result.released) {
      await this.holds.afterExpired(result.released, null);
    }
    if (result.outcome === 'CONFIRMED') await this.notifyChanged(result.change);
    return result.outcome;
  }

  // ---------- Internals ----------

  private async plan(
    booking: StoredBooking,
    direction: TripDirection,
    flightId: string,
    now: Date,
    session?: ClientSession,
  ): Promise<FlightChangePlan> {
    const flights = await this.flightsService.findFlightsForBooking(
      [
        ...booking.segments.map((segment) => segment.flightId.toString()),
        flightId,
      ],
      session,
    );
    return planFlightChange({
      booking,
      direction,
      newFlightId: flightId,
      flights,
      now,
    });
  }

  // The booking's segment for this direction becomes the new flight, with the new price and
  // policies, conditional on the booking still being Confirmed on the old flight; the old
  // flight's confirmed seats go back to inventory (§4.2 Cancel confirmed n) and its seat
  // assignments are deleted (FLT-28: "when a booking changes flight, delete the seat assignment
  // of the replaced segment in the same transaction, so the old seat is freed"). The other
  // flight's assignments stay.
  private async applyInSession(
    booking: StoredBooking,
    change: ChangeToApply,
    session: ClientSession,
  ): Promise<void> {
    const index = booking.segments.findIndex(
      (segment) =>
        segment.direction === change.direction &&
        segment.flightId.equals(change.from.flightId),
    );
    const updated =
      index === -1
        ? { matchedCount: 0 }
        : await this.bookingModel
            .updateOne(
              {
                _id: booking._id,
                status: BookingStatus.CONFIRMED,
                [`segments.${index}.flightId`]: change.from.flightId,
              },
              {
                $set: {
                  [`segments.${index}`]: change.to,
                  priceSnapshot: change.newPrice,
                  policySnapshots: change.newPolicySnapshots,
                },
              },
              { session },
            )
            .exec();
    if (updated.matchedCount !== 1) {
      // Read in this transaction a moment ago: a parallel writer conflicts instead. Abort.
      throw new Error(
        `Flight booking ${booking._id.toString()} is no longer Confirmed on flight ${change.from.flightId.toString()}`,
      );
    }
    await this.flightsService.cancelConfirmedSeats(
      change.from.flightId.toString(),
      change.from.cabinId.toString(),
      change.seats,
      session,
    );
    await this.seatAssignmentModel.deleteMany(
      { bookingId: booking._id, flightId: change.from.flightId },
      { session },
    );
  }

  private toQuote(
    booking: StoredBooking,
    plan: FlightChangePlan,
    pending: StoredChange | null,
  ): FlightChangeQuote {
    // The traveler's own pending hold on this cabin is theirs to move.
    const ownHold =
      pending &&
      pending.to.flightId.toString() === plan.newFlight.id &&
      pending.to.cabinId.toString() === plan.newCabin.id
        ? pending.seats
        : 0;
    const airline = plan.newFlight.airline;
    return {
      bookingId: booking._id.toString(),
      direction: plan.direction,
      from: toSegmentViews([plan.from])[0],
      to: {
        ...toSegmentViews([plan.to])[0],
        seatsAvailable: plan.newCabin.seatsAvailable + ownHold,
      },
      oldLegMinor: plan.oldLegMinor,
      newLegMinor: plan.newLegMinor,
      differenceMinor: plan.differenceMinor,
      newTotalMinor: plan.newPrice.totalMinor,
      currency: plan.newPrice.currency,
      airlineChanged: plan.airlineChanged,
      policies: plan.airlineChanged
        ? {
            airlineId: airline.id,
            airlineName: airline.name,
            cancellation: toCancellationView(airline.cancellationPolicy),
            baggage: {
              extraBagPriceMinor:
                airline.baggagePolicy?.extraBag.priceMinor ?? null,
              maxExtraBagsPerPassenger:
                airline.baggagePolicy?.extraBag.maxExtraBagsPerPassenger ?? 0,
            },
          }
        : null,
      pendingChange: pending ? toChangeView(pending) : null,
    };
  }

  // GEN-01: the traveler's booking now flies the new flight (in-app). Best effort: never undoes
  // the change. A lower fare's refund sends its own REFUND_ISSUED.
  private async notifyChanged(change: StoredChange): Promise<void> {
    try {
      const booking = await this.bookingModel
        .findById(change.bookingId)
        .select({ bookingReference: 1 })
        .lean<{ bookingReference?: string | null }>()
        .exec();
      const snapshot = change.to.flightSnapshot;
      const departure = toLocalFlightTime(
        snapshot.departureUtc,
        snapshot.originTimeZone,
      );
      const amount = (minor: number) =>
        `${(minor / 100).toFixed(2)} ${change.currency}`;
      const money =
        change.differenceMinor > 0
          ? ` You paid the fare difference of ${amount(change.differenceMinor)}.`
          : change.differenceMinor < 0
            ? ` The lower fare, ${amount(-change.differenceMinor)}, is being refunded to your card.`
            : '';
      await this.notificationsService.notify(change.userId, {
        type: NotificationType.BOOKING_CHANGED,
        title:
          `Flight booking changed: ${booking?.bookingReference ?? ''}`.trim(),
        message:
          `Your ${change.direction.toLowerCase()} flight is now ${snapshot.airlineCode} ${snapshot.flightNumber} ` +
          `${snapshot.originAirportId}-${snapshot.destinationAirportId} on ${departure.local.replace('T', ' ')} (${departure.timeZone}).` +
          `${money} Choose a seat on the new flight if you like; your e-ticket shows the new flight.`,
        payload: {
          bookingType: BookingType.FLIGHT,
          bookingId: change.bookingId.toString(),
        },
      });
    } catch (error) {
      this.logger.error(
        `Flight change ${change._id.toString()} was applied, but its notification failed`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
