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
import { Connection, Model, Types, isValidObjectId } from 'mongoose';

import {
  generateBookingReference,
  isDuplicateReferenceError,
} from '../../common/booking/booking-reference';
import { withTransaction } from '../../common/database/with-transaction';
import { BookingStatus, PaymentStatus } from '../../common/enums/shared.enums';
import type { CancellationPolicy } from '../../common/schemas/cancellation-policy.schema';
import {
  HOLD_SWEEP_CRON,
  HOTEL_HOLD_MINUTES,
} from '../../config/business.constants';
import { canTransition } from '../flight-bookings/booking-lifecycle';
import {
  HotelsService,
  stayNights,
  todayInZone,
} from '../hotels/hotels.service';
import type { RoomForBooking } from '../hotels/hotels.service';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import type {
  BookingPaymentHandler,
  ConfirmOutcome,
  PayableBooking,
} from '../payments/booking-payment-handler';
import { BookingType } from '../payments/payments.enums';
import { PaymentsService } from '../payments/payments.service';
import { CreateHotelBookingDto } from './dto/create-hotel-booking.dto';
import { HotelBooking } from './schemas/hotel-booking.schema';

const MS_PER_MINUTE = 60_000;

// ---------- Views ----------

// PAY-02: the hotel policies accepted before payment, snapshotted on the reservation.
export interface HotelPolicySnapshotView {
  checkInTime: string;
  checkOutTime: string;
  timeZone: string;
  houseRules: string | null;
  cancellationPolicy: CancellationPolicy;
}

// PAY-02: "show the provider's policies (hotel: cancellation policy and check-in/check-out
// times)": the accepted snapshot once accepted, else the hotel's current policies.
export interface HotelReservationPoliciesView {
  reservationId: string;
  hotel: { id: string; name: string | null };
  checkInTime: string;
  checkOutTime: string;
  timeZone: string;
  houseRules: string | null;
  cancellationPolicy: CancellationPolicy | null;
  accepted: boolean;
  policyAcceptedAt: Date | null;
}

// HTL-16 / HTL-18: the reservation as its owner sees it. HTL-17: once Confirmed it also
// carries what the confirmation page shows (reference, confirmation time, accepted policies).
export interface HotelReservationView {
  id: string;
  status: BookingStatus;
  bookingReference: string | null;
  confirmedAt: Date | null;
  paymentStatus: PaymentStatus | null;
  policyAcceptedAt: Date | null;
  policies: HotelPolicySnapshotView | null;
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

// PAY-01 / PAY-02: the reservation is no longer Pending Payment (paid, expired, ...).
const notPendingPayment = (status: BookingStatus) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'INVALID_STATE_TRANSITION',
    message: `The reservation is ${status.toLowerCase().replace('_', ' ')}, not pending payment`,
  });

// HTL-18: the 10-minute hold has ended, so nothing more can be accepted or paid.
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

// hotel.schema SERVICE-RULE: a hotel with no cancellationPolicy is not bookable.
const hotelHasNoPolicy = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'CONFLICT',
    message:
      'This hotel has not published a cancellation policy yet, so it cannot be paid for',
  });

// HTL-17: the reservation's nights are no longer held for it, so it cannot be confirmed.
class NoInventoryToConfirm extends Error {}

// HTL-17: a duplicate reference is retried with a new one; 36^6 references make more than one
// collision in a row practically impossible.
const MAX_REFERENCE_ATTEMPTS = 5;

// A reservation whose transaction kept conflicting with parallel writes until withTransaction's
// retry deadline: nothing was written; the user can retry.
const reservationBusy = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'CONFLICT',
    message: 'The hotel is busy right now; nothing was held. Please try again.',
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
  policySnapshot?: {
    cancellationPolicy: CancellationPolicy;
    houseRules?: string | null;
    checkInTime: string;
    checkOutTime: string;
    timeZone: string;
  } | null;
  policyAcceptedAt?: Date | null;
  bookingReference?: string | null;
  confirmedAt?: Date | null;
  paymentStatus?: PaymentStatus | null;
  createdAt: Date;
}

const toPolicySnapshotView = (
  snapshot: NonNullable<StoredReservation['policySnapshot']>,
): HotelPolicySnapshotView => ({
  checkInTime: snapshot.checkInTime,
  checkOutTime: snapshot.checkOutTime,
  timeZone: snapshot.timeZone,
  houseRules: snapshot.houseRules ?? null,
  cancellationPolicy: {
    version: snapshot.cancellationPolicy.version,
    updatedAt: snapshot.cancellationPolicy.updatedAt,
    refundable: snapshot.cancellationPolicy.refundable,
    tiers: snapshot.cancellationPolicy.tiers.map((tier) => ({
      minHoursBefore: tier.minHoursBefore,
      refundPercent: tier.refundPercent,
      flatFeeMinor: tier.flatFeeMinor,
    })),
    description: snapshot.cancellationPolicy.description,
  },
});

// HTL-17: amounts are minor units of the single platform currency (PAY-04, two decimals).
const formatAmount = (minor: number, currency: string): string =>
  `${(minor / 100).toFixed(2)} ${currency}`;

const toView = (
  reservation: StoredReservation,
  hotelName: string | null,
): HotelReservationView => ({
  id: reservation._id.toString(),
  status: reservation.status,
  bookingReference: reservation.bookingReference ?? null,
  confirmedAt: reservation.confirmedAt ?? null,
  paymentStatus: reservation.paymentStatus ?? null,
  policyAcceptedAt: reservation.policyAcceptedAt ?? null,
  policies: reservation.policySnapshot
    ? toPolicySnapshotView(reservation.policySnapshot)
    : null,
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
});

// HTL-16: "book one or more available rooms in the same hotel for the same dates in one
// reservation, assigning adults and children (ages 0-17) to each room, with at least one adult
// per reservation. No room's guests may exceed its maximum occupancy."
// HTL-18: "When a user proceeds to payment, the system shall hold all selected rooms together for
// 10 minutes as one Pending Payment reservation. If any room overlaps a Confirmed reservation, an
// unexpired hold or a blocked range, the whole request is rejected and nothing is held. If
// payment does not succeed within the hold, the reservation becomes Expired and the rooms are
// released. Dates must satisfy check-out after check-in and check-in not in the past."
//
// PAY-02 (hotel side): show the hotel's policies and record their acceptance before payment.
// HTL-17: "After successful payment, the system shall set the reservation (all its rooms) to
// Confirmed, generate a unique booking reference, show a confirmation page and send an in-app
// notification with the reservation details." PaymentsService calls this service through the
// BookingPaymentHandler registered below, only after Stripe verified the payment (PAY-01).
@Injectable()
export class HotelCheckoutService
  implements OnModuleInit, BookingPaymentHandler
{
  private readonly logger = new Logger(HotelCheckoutService.name);

  constructor(
    @InjectModel(HotelBooking.name)
    private readonly reservationModel: Model<HotelBooking>,
    @InjectConnection() private readonly connection: Connection,
    private readonly hotelsService: HotelsService,
    private readonly paymentsService: PaymentsService,
    private readonly notificationsService: NotificationsService,
  ) {}

  // PAY-01 / HTL-17: payments reaches hotel reservations through this handler; the module
  // imports PaymentsModule, never the other way round (ARCHITECTURE.md §5).
  onModuleInit(): void {
    this.paymentsService.registerHandler(BookingType.HOTEL, this);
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
    const owned = { _id: id, userId: new Types.ObjectId(userId) };
    if (!(await this.reservationModel.exists(owned).exec())) {
      throw reservationNotFound();
    }

    await this.expireBooking(id);
    const reservation = await this.reservationModel
      .findOne(owned)
      .lean<StoredReservation>()
      .exec();
    if (!reservation) throw reservationNotFound();
    const names = await this.hotelsService.findNamesByIds([
      reservation.hotelId.toString(),
    ]);
    return toView(
      reservation,
      names.get(reservation.hotelId.toString()) ?? null,
    );
  }

  // ---------- PAY-02 ----------

  // PAY-02: the policies to show before payment: the accepted snapshot once accepted, else the
  // hotel's current policies. The owner's reservation only (ACC-11).
  async getPolicies(
    userId: string,
    id: string,
  ): Promise<HotelReservationPoliciesView> {
    const reservation = await this.findOwned(userId, id);
    if (reservation.policySnapshot && reservation.policyAcceptedAt) {
      const names = await this.hotelsService.findNamesByIds([
        reservation.hotelId.toString(),
      ]);
      return this.toPoliciesView(
        reservation,
        names.get(reservation.hotelId.toString()) ?? null,
        toPolicySnapshotView(reservation.policySnapshot),
      );
    }
    const current = await this.hotelsService.findPoliciesForBooking(
      reservation.hotelId,
    );
    if (!current) throw hotelNotFound();
    return this.toPoliciesView(reservation, current.hotelName, {
      checkInTime: current.checkInTime,
      checkOutTime: current.checkOutTime,
      timeZone: current.timeZone,
      houseRules: current.houseRules,
      cancellationPolicy: current.cancellationPolicy,
    });
  }

  // PAY-02: "require an acceptance checkbox ... acceptance is stored with a timestamp". The
  // hotel's policies as they are now are snapshotted on the reservation, so a later change by
  // the moderator never alters what this guest accepted (HTL-10, HTL-21). Only while the
  // reservation is Pending Payment and inside its hold; accepting again changes nothing.
  async acceptPolicies(
    userId: string,
    id: string,
  ): Promise<HotelReservationPoliciesView> {
    await this.findOwned(userId, id);
    await this.expireBooking(id);
    const reservation = await this.findOwned(userId, id);
    if (reservation.policyAcceptedAt) return this.getPolicies(userId, id);
    if (reservation.status !== BookingStatus.PENDING_PAYMENT) {
      throw notPendingPayment(reservation.status);
    }

    const policies = await this.hotelsService.findPoliciesForBooking(
      reservation.hotelId,
    );
    if (!policies) throw hotelNotFound();
    if (!policies.cancellationPolicy) throw hotelHasNoPolicy();

    const now = new Date();
    await this.reservationModel
      .updateOne(
        {
          _id: reservation._id,
          userId: reservation.userId,
          ...pendingAndUnexpired(now),
          policyAcceptedAt: null,
        },
        {
          $set: {
            policySnapshot: {
              cancellationPolicy: policies.cancellationPolicy,
              ...(policies.houseRules !== null && {
                houseRules: policies.houseRules,
              }),
              checkInTime: policies.checkInTime,
              checkOutTime: policies.checkOutTime,
              timeZone: policies.timeZone,
            },
            policyAcceptedAt: now,
          },
        },
      )
      .exec();

    // Accepted now, or by a parallel request (either way it is the stored acceptance). If
    // neither, the hold ended in between.
    const after = await this.findOwned(userId, id);
    if (!after.policyAcceptedAt) {
      if (after.status !== BookingStatus.PENDING_PAYMENT) {
        throw notPendingPayment(after.status);
      }
      throw holdExpired();
    }
    return this.getPolicies(userId, id);
  }

  // ---------- PAY-01 handler (BookingPaymentHandler) ----------

  // SCHEMA.md §7.3 preconditions for a payment: the caller's own reservation, Pending Payment,
  // inside its hold, policies accepted. The amount is the reservation's price snapshot.
  async getPayable(
    bookingId: string,
    userId: string,
    now: Date,
  ): Promise<PayableBooking> {
    const reservation = await this.findOwned(userId, bookingId);
    if (reservation.status !== BookingStatus.PENDING_PAYMENT) {
      throw notPendingPayment(reservation.status);
    }
    if (reservation.holdExpiresAt.getTime() <= now.getTime()) {
      throw holdExpired();
    }
    if (!reservation.policyAcceptedAt) throw policiesNotAccepted();
    return {
      amountMinor: reservation.priceSnapshot.totalMinor,
      currency: reservation.priceSnapshot.currency,
      holdExpiresAt: reservation.holdExpiresAt,
    };
  }

  // The latest payment attempt, shown on a Pending Payment reservation. A Confirmed one gets
  // SUCCEEDED from confirmPaid; an Expired one keeps what it had.
  async recordPaymentStatus(
    bookingId: string,
    paymentId: Types.ObjectId,
    status: PaymentStatus,
  ): Promise<void> {
    await this.reservationModel
      .updateOne(
        { _id: bookingId, status: BookingStatus.PENDING_PAYMENT },
        { $set: { paymentStatus: status, latestPaymentId: paymentId } },
      )
      .exec();
  }

  // ---------- HTL-17 ----------

  // HTL-17, after Stripe verified the payment (never from the client). One transaction: every
  // HELD night of the reservation becomes BOOKED ("all its rooms"), and the reservation goes
  // PENDING_PAYMENT -> CONFIRMED (GEN-11) with a new unique reference. If not every night is
  // still held for it, nothing changes and the money must go back (NO_INVENTORY). A payment
  // whose success arrives after the hold ended but before the sweep expired the reservation
  // still finds its nights held, so it is confirmed (SCHEMA.md §7.4 step 6, "reacquire"); once
  // Expired it cannot be (GEN-11 has no Expired -> Confirmed). Repeated calls are no-ops.
  async confirmPaid(
    bookingId: string,
    paymentId: Types.ObjectId,
  ): Promise<ConfirmOutcome> {
    if (
      !canTransition(BookingStatus.PENDING_PAYMENT, BookingStatus.CONFIRMED)
    ) {
      throw new Error('GEN-11 no longer allows PENDING_PAYMENT -> CONFIRMED');
    }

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
            if (!reservation) {
              throw new Error(`Hotel reservation ${bookingId} does not exist`);
            }
            if (
              reservation.status === BookingStatus.CONFIRMED ||
              reservation.status === BookingStatus.COMPLETED
            ) {
              return { outcome: 'ALREADY_CONFIRMED' as const };
            }
            if (reservation.status !== BookingStatus.PENDING_PAYMENT) {
              return { outcome: 'NO_INVENTORY' as const };
            }

            const nights = reservation.rooms.length * reservation.nightCount;
            const booked = await this.hotelsService.bookHeldNights(
              reservation._id,
              session,
            );
            if (booked !== nights) throw new NoInventoryToConfirm();

            const confirmed = await this.reservationModel
              .findOneAndUpdate(
                { _id: reservation._id, status: BookingStatus.PENDING_PAYMENT },
                {
                  $set: {
                    status: BookingStatus.CONFIRMED,
                    bookingReference: generateBookingReference(),
                    confirmedAt: new Date(),
                    paymentStatus: PaymentStatus.SUCCEEDED,
                    latestPaymentId: paymentId,
                  },
                },
                { session, new: true },
              )
              .lean<StoredReservation>()
              .exec();
            if (!confirmed) throw new NoInventoryToConfirm();
            return { outcome: 'CONFIRMED' as const, reservation: confirmed };
          },
        );
        if (result.outcome === 'CONFIRMED') {
          await this.notifyConfirmed(result.reservation);
        }
        return result.outcome;
      } catch (error) {
        if (error instanceof NoInventoryToConfirm) return 'NO_INVENTORY';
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
      const hotelName = names.get(reservation.hotelId.toString()) ?? 'the hotel';
      const policy = reservation.policySnapshot;
      const rooms = reservation.rooms
        .map((room) => `${room.roomNumber} (${room.roomType})`)
        .join(', ');
      const nights = `${reservation.nightCount} night${reservation.nightCount === 1 ? '' : 's'}`;
      const guests = `${reservation.guestCount} guest${reservation.guestCount === 1 ? '' : 's'}`;
      await this.notificationsService.notify(reservation.userId, {
        type: NotificationType.BOOKING_CONFIRMED,
        title: `Hotel reservation confirmed: ${reservation.bookingReference}`,
        message:
          `Your reservation at ${hotelName} is confirmed. Booking reference ${reservation.bookingReference}. ` +
          `Check-in ${reservation.checkInDate}${policy ? ` from ${policy.checkInTime}` : ''}, ` +
          `check-out ${reservation.checkOutDate}${policy ? ` by ${policy.checkOutTime}` : ''} (${nights}). ` +
          `Room${reservation.rooms.length === 1 ? '' : 's'}: ${rooms}; ${guests}. ` +
          `Total paid: ${formatAmount(reservation.priceSnapshot.totalMinor, reservation.priceSnapshot.currency)}.`,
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

  // The caller's own reservation; anyone else's, unknown or malformed → the same 404 (ACC-11).
  private async findOwned(
    userId: string,
    id: string,
  ): Promise<StoredReservation> {
    if (!isValidObjectId(id)) throw reservationNotFound();
    const reservation = await this.reservationModel
      .findOne({ _id: id, userId: new Types.ObjectId(userId) })
      .lean<StoredReservation>()
      .exec();
    if (!reservation) throw reservationNotFound();
    return reservation;
  }

  private toPoliciesView(
    reservation: StoredReservation,
    hotelName: string | null,
    policies: Omit<HotelPolicySnapshotView, 'cancellationPolicy'> & {
      cancellationPolicy: CancellationPolicy | null;
    },
  ): HotelReservationPoliciesView {
    return {
      reservationId: reservation._id.toString(),
      hotel: { id: reservation.hotelId.toString(), name: hotelName },
      ...policies,
      accepted: reservation.policyAcceptedAt != null,
      policyAcceptedAt: reservation.policyAcceptedAt ?? null,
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
    const expired = await withTransaction(this.connection, async (session) => {
      const reservation = await this.reservationModel
        .findOneAndUpdate(
          { _id: id, ...pendingAndExpired(now) },
          { $set: { status: BookingStatus.EXPIRED } },
          { session },
        )
        .lean<StoredReservation>()
        .exec();
      if (!reservation) return null;
      await this.hotelsService.releaseHeldNights(reservation._id, session);
      return reservation;
    });
    if (!expired) return false;

    try {
      await this.paymentsService.onBookingExpired(
        BookingType.HOTEL,
        expired._id.toString(),
      );
    } catch (error) {
      this.logger.error(
        `Hotel reservation ${expired._id.toString()} expired, but the payment hook failed`,
        error instanceof Error ? error.stack : String(error),
      );
    }
    return true;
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
