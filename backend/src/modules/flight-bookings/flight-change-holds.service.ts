import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import { ClientSession, Connection, Model, QueryFilter, Types } from 'mongoose';

import { withTransaction } from '../../common/database/with-transaction';
import { HOLD_SWEEP_CRON } from '../../config/business.constants';
import {
  FlightsService,
  type FlightScheduleUpdate,
} from '../flights/flights.service';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import { BookingType } from '../payments/payments.enums';
import { PaymentsService } from '../payments/payments.service';
import { FlightChangeStatus } from './flight-bookings.enums';
import type { PaymentStatus } from '../../common/enums/shared.enums';
import type { PriceValue } from './booking-rules';
import type { StoredBooking, StoredSegment } from './flight-checkout.service';
import { FlightBookingChange } from './schemas/flight-booking-change.schema';

// A flight_booking_changes document as read (lean).
export interface StoredChange {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  bookingId: Types.ObjectId;
  direction: StoredSegment['direction'];
  from: { flightId: Types.ObjectId; cabinId: Types.ObjectId };
  to: StoredSegment;
  seats: number;
  newPrice: PriceValue;
  newPolicySnapshots: NonNullable<StoredBooking['policySnapshots']>;
  oldLegMinor: number;
  newLegMinor: number;
  differenceMinor: number;
  currency: string;
  status: FlightChangeStatus;
  holdExpiresAt: Date | null;
  policyAcceptedAt: Date | null;
  latestPaymentId: Types.ObjectId | null;
  paymentStatus: PaymentStatus | null;
  appliedAt: Date | null;
  expiredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

// Why a pending change was expired, for its owner's notification (none when the traveler replaced
// it or cancelled the booking themselves).
export type ChangeExpiryReason = 'HOLD_ENDED' | 'FLIGHT_CANCELLED' | null;

// FLT-27: the holds of flight changes waiting for payment, and their release. Kept apart from
// FlightChangeService so the booking transitions in FlightCheckoutService (FLT-26 cancel, FLT-06
// settlement) can release a booking's pending change in their own transaction without a cycle:
// it needs only its model, the flight inventory and payments.
@Injectable()
export class FlightChangeHolds {
  private readonly logger = new Logger(FlightChangeHolds.name);

  constructor(
    @InjectModel(FlightBookingChange.name)
    private readonly changeModel: Model<FlightBookingChange>,
    @InjectConnection() private readonly connection: Connection,
    private readonly flightsService: FlightsService,
    private readonly paymentsService: PaymentsService,
    private readonly notificationsService: NotificationsService,
  ) {}

  // FLT-05 / GEN-06: a pending change to a flight whose times moved carries the new times, so
  // applying it later never writes the old ones onto the booking. In the flight's transaction.
  async moveFlightTimes(
    update: FlightScheduleUpdate,
    session: ClientSession,
  ): Promise<void> {
    const flightId = new Types.ObjectId(update.flightId);
    await this.changeModel
      .updateMany(
        { 'to.flightId': flightId, status: FlightChangeStatus.PENDING_PAYMENT },
        {
          $set: {
            'to.flightSnapshot.departureUtc': update.departureUtc,
            'to.flightSnapshot.arrivalUtc': update.arrivalUtc,
          },
        },
        { session },
      )
      .exec();
  }

  // PENDING_PAYMENT -> EXPIRED for every pending change matching `filter`, each conditional on
  // still being pending, and only then its held seats on the new flight released (§4.2 Release
  // hold n): a hold is released at most once. In the caller's transaction. Returns the changes
  // this call expired; call afterExpired with them once it has committed.
  async expireInSession(
    filter: QueryFilter<FlightBookingChange>,
    now: Date,
    session: ClientSession,
  ): Promise<StoredChange[]> {
    const pending = await this.changeModel
      .find({ ...filter, status: FlightChangeStatus.PENDING_PAYMENT })
      .select({ _id: 1 })
      .session(session)
      .lean<{ _id: Types.ObjectId }[]>()
      .exec();
    const expired: StoredChange[] = [];
    for (const { _id } of pending) {
      const change = await this.changeModel
        .findOneAndUpdate(
          { _id, status: FlightChangeStatus.PENDING_PAYMENT },
          { $set: { status: FlightChangeStatus.EXPIRED, expiredAt: now } },
          { session, returnDocument: 'after' },
        )
        .lean<StoredChange>()
        .exec();
      if (!change) continue;
      await this.flightsService.releaseSeats(
        change.to.flightId.toString(),
        change.to.cabinId.toString(),
        change.seats,
        session,
      );
      expired.push(change);
    }
    return expired;
  }

  // After the expiry committed: PAY-01 "when the hold expires the PaymentIntent is cancelled" (a
  // success Stripe still reports later finds the change Expired and is refunded in full), and
  // the owner is told why, unless they caused it. Best effort; never undoes the expiry.
  async afterExpired(
    changes: StoredChange[],
    reason: ChangeExpiryReason,
  ): Promise<void> {
    for (const change of changes) {
      try {
        await this.paymentsService.onBookingExpired(
          BookingType.FLIGHT_CHANGE,
          change._id.toString(),
        );
      } catch (error) {
        this.logger.error(
          `Flight change ${change._id.toString()} expired, but the payment hook failed`,
          error instanceof Error ? error.stack : String(error),
        );
      }
      if (!reason) continue;
      const flight = `${change.to.flightSnapshot.airlineCode} ${change.to.flightSnapshot.flightNumber}`;
      try {
        await this.notificationsService.notify(change.userId, {
          type: NotificationType.BOOKING_EXPIRED,
          title: 'Flight change not completed',
          message:
            reason === 'HOLD_ENDED'
              ? `Your change to flight ${flight} was not paid within the hold time, so the seats were released. Your booking is unchanged.`
              : `Flight ${flight}, which you were changing to, was cancelled by the airline. Your booking is unchanged; if a payment for the change was in progress, it will be refunded in full.`,
          payload: {
            bookingType: BookingType.FLIGHT,
            bookingId: change.bookingId.toString(),
          },
        });
      } catch (error) {
        this.logger.error(
          `Flight change ${change._id.toString()} expired, but its notification failed`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }

  // FLT-22 for changes: every pending change whose hold has passed (of one booking, or all of
  // them for the sweep), each in its own transaction. Returns how many it expired.
  async expireDue(now = new Date(), bookingId?: Types.ObjectId | string) {
    const due = await this.changeModel
      .find({
        status: FlightChangeStatus.PENDING_PAYMENT,
        holdExpiresAt: { $lte: now },
        ...(bookingId && {
          bookingId: new Types.ObjectId(bookingId.toString()),
        }),
      })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }[]>()
      .exec();
    return this.expireEach(
      due.map((change) => change._id),
      { holdExpiresAt: { $lte: now } },
      now,
      'HOLD_ENDED',
    );
  }

  // FLT-06: "pending seat holds are released" also for the changes waiting for payment onto a
  // flight the airline cancelled. Each in its own transaction. Returns how many it expired.
  async expireForCancelledFlights(
    flightIds: string[],
    now = new Date(),
  ): Promise<number> {
    if (flightIds.length === 0) return 0;
    const due = await this.changeModel
      .find({
        status: FlightChangeStatus.PENDING_PAYMENT,
        'to.flightId': {
          $in: flightIds.map((id) => new Types.ObjectId(id)),
        },
      })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }[]>()
      .exec();
    return this.expireEach(
      due.map((change) => change._id),
      {},
      now,
      'FLIGHT_CANCELLED',
    );
  }

  private async expireEach(
    ids: Types.ObjectId[],
    filter: QueryFilter<FlightBookingChange>,
    now: Date,
    reason: ChangeExpiryReason,
  ): Promise<number> {
    let count = 0;
    for (const _id of ids) {
      try {
        const expired = await withTransaction(this.connection, (session) =>
          this.expireInSession({ ...filter, _id }, now, session),
        );
        await this.afterExpired(expired, reason);
        count += expired.length;
      } catch (error) {
        this.logger.error(
          `Flight change ${_id.toString()} could not be expired; it is retried on the next sweep`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return count;
  }

  // HOLD_SWEEP_CRON (every minute). Only scheduled when ScheduleModule is registered, which
  // AppModule skips in tests; tests call expireDue directly.
  @Cron(HOLD_SWEEP_CRON)
  async runScheduledSweep(): Promise<void> {
    await this.expireDue();
  }

  // The booking's change waiting for payment, if any.
  findPending(
    bookingId: Types.ObjectId | string,
    session?: ClientSession,
  ): Promise<StoredChange | null> {
    return this.changeModel
      .findOne({
        bookingId: new Types.ObjectId(bookingId.toString()),
        status: FlightChangeStatus.PENDING_PAYMENT,
      })
      .session(session ?? null)
      .lean<StoredChange>()
      .exec();
  }

  // PAY-03 / FLT-27: who else paid for the booking: each applied change whose fare difference was
  // paid (its payment "booking" is the change). A refund of the booking is taken from those
  // payments too (RefundsService.recordRefunds extraPayers).
  async paidChangePayers(
    bookingId: Types.ObjectId | string,
    session?: ClientSession,
  ): Promise<{ bookingType: BookingType; bookingId: Types.ObjectId }[]> {
    const paid = await this.changeModel
      .find({
        bookingId: new Types.ObjectId(bookingId.toString()),
        status: FlightChangeStatus.APPLIED,
        differenceMinor: { $gt: 0 },
      })
      .select({ _id: 1 })
      .session(session ?? null)
      .lean<{ _id: Types.ObjectId }[]>()
      .exec();
    return paid.map((change) => ({
      bookingType: BookingType.FLIGHT_CHANGE,
      bookingId: change._id,
    }));
  }
}
