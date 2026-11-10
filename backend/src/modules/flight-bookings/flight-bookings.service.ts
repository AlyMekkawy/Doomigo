import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model, QueryFilter, Types } from 'mongoose';

import { bookingTransition } from '../../common/booking/booking-lifecycle';
import { withTransaction } from '../../common/database/with-transaction';
import { BookingStatus, CabinClass } from '../../common/enums/shared.enums';
import { FLIGHT_HOLD_MINUTES } from '../../config/business.constants';
import { FlightStatus } from '../flights/flights.enums';
import { BookableFlight, FlightsService } from '../flights/flights.service';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import { BookingType } from '../payments/payments.enums';
import { CreateFlightHoldDto } from './dto/create-flight-hold.dto';
import {
  HoldReleaseReason,
  HoldStatus,
  TripDirection,
  TripType,
} from './flight-bookings.enums';
import { FlightBooking } from './schemas/flight-booking.schema';
import { FlightHold } from './schemas/flight-hold.schema';

// FLT-22: a seat hold as returned to its owner.
export interface FlightHoldItemView {
  direction: TripDirection;
  flightId: string;
  cabinId: string;
  cabinClass: CabinClass;
  seatCount: number;
}

export interface FlightHoldView {
  id: string;
  tripType: TripType;
  items: FlightHoldItemView[];
  passengerCounts: { adults: number; children: number; infants: number };
  status: HoldStatus;
  expiresAt: Date;
  createdAt: Date;
}

interface HoldItem {
  direction: TripDirection;
  flightId: Types.ObjectId;
  cabinId: Types.ObjectId;
  cabinClass: CabinClass;
  seatCount: number;
}

interface StoredHold {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  tripType: TripType;
  items: HoldItem[];
  passengerCounts: { adults: number; children: number; infants: number };
  status: HoldStatus;
  expiresAt: Date;
  bookingId: Types.ObjectId | null;
  createdAt: Date;
}

const DIRECTION_LABEL: Record<TripDirection, string> = {
  [TripDirection.OUTBOUND]: 'outbound',
  [TripDirection.RETURN]: 'return',
};

// The outbound leg is always items[0].
const directionOrder = (direction: TripDirection) =>
  direction === TripDirection.OUTBOUND ? 0 : 1;

const itemsError = (message: string) =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    details: { items: [message] },
  });

const legNotFound = (direction: TripDirection, what: 'flight' | 'cabin') =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message:
      what === 'flight'
        ? `The ${DIRECTION_LABEL[direction]} flight was not found`
        : `The ${DIRECTION_LABEL[direction]} flight has no such cabin`,
  });

// SCHEMA §4.2: a failed reservation is 409 INSUFFICIENT_INVENTORY, whatever the reason.
const flightNotBookable = (direction: TripDirection) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'INSUFFICIENT_INVENTORY',
    message: `The ${DIRECTION_LABEL[direction]} flight is no longer open for booking`,
  });

const notEnoughSeats = (item: HoldItem) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'INSUFFICIENT_INVENTORY',
    message: `Not enough seats remain in the ${item.cabinClass} cabin of the ${DIRECTION_LABEL[item.direction]} flight for ${item.seatCount} passenger(s)`,
  });

// SCHEMA §5.2: the return leaves from where the outbound lands, goes back to where it left, and
// departs after the outbound arrives.
const assertRoundTrip = (outbound: BookableFlight, inbound: BookableFlight) => {
  if (
    inbound.originAirportId !== outbound.destinationAirportId ||
    inbound.destinationAirportId !== outbound.originAirportId
  ) {
    throw itemsError(
      'The return flight must fly from the outbound destination back to the outbound origin',
    );
  }
  if (inbound.departureUtc.getTime() <= outbound.arrivalUtc.getTime()) {
    throw itemsError(
      'The return flight must depart after the outbound flight arrives',
    );
  }
};

const toHoldView = (hold: StoredHold): FlightHoldView => ({
  id: hold._id.toString(),
  tripType: hold.tripType,
  items: hold.items.map((item) => ({
    direction: item.direction,
    flightId: item.flightId.toString(),
    cabinId: item.cabinId.toString(),
    cabinClass: item.cabinClass,
    seatCount: item.seatCount,
  })),
  passengerCounts: {
    adults: hold.passengerCounts.adults,
    children: hold.passengerCounts.children,
    infants: hold.passengerCounts.infants,
  },
  status: hold.status,
  expiresAt: hold.expiresAt,
  createdAt: hold.createdAt,
});

export interface AdminFlightBookingFilter {
  status?: BookingStatus;
  createdFrom?: Date; // inclusive
  createdBefore?: Date; // exclusive
  take: number; // the newest `take` bookings are returned
}

// ACC-17: one flight booking as shown in the admin booking list (snapshot data only).
export interface AdminFlightBookingRow {
  id: string;
  userId: string;
  reference: string | null;
  airlines: { id: string; name: string }[];
  travelStart: Date;
  travelEnd: Date;
  amount: { totalMinor: number; currency: string };
  status: BookingStatus;
  createdAt: Date;
}

interface StoredAdminFlightBooking {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  bookingReference: string | null;
  segments: {
    flightSnapshot: {
      airlineId: Types.ObjectId;
      airlineName: string;
      departureUtc: Date;
      arrivalUtc: Date;
    };
  }[];
  priceSnapshot: { totalMinor: number; currency: string };
  status: BookingStatus;
  createdAt: Date;
}

const toAdminRow = (row: StoredAdminFlightBooking): AdminFlightBookingRow => {
  const snapshots = row.segments.map((segment) => segment.flightSnapshot);
  const airlines = new Map<string, string>();
  for (const snapshot of snapshots) {
    airlines.set(snapshot.airlineId.toString(), snapshot.airlineName);
  }
  const departures = snapshots.map((s) => s.departureUtc.getTime());
  const arrivals = snapshots.map((s) => s.arrivalUtc.getTime());

  return {
    id: row._id.toString(),
    userId: row.userId.toString(),
    reference: row.bookingReference ?? null,
    airlines: [...airlines].map(([id, name]) => ({ id, name })),
    travelStart: new Date(Math.min(...departures)),
    travelEnd: new Date(Math.max(...arrivals)),
    amount: {
      totalMinor: row.priceSnapshot.totalMinor,
      currency: row.priceSnapshot.currency,
    },
    status: row.status,
    createdAt: row.createdAt,
  };
};

@Injectable()
export class FlightBookingsService {
  private readonly logger = new Logger(FlightBookingsService.name);

  constructor(
    @InjectModel(FlightBooking.name)
    private readonly flightBookingModel: Model<FlightBooking>,
    @InjectModel(FlightHold.name)
    private readonly flightHoldModel: Model<FlightHold>,
    @InjectConnection() private readonly connection: Connection,
    private readonly flightsService: FlightsService,
    private readonly notificationsService: NotificationsService,
  ) {}

  // FLT-22: when the user proceeds to payment, the seats are reserved for FLIGHT_HOLD_MINUTES.
  // One transaction reserves every leg and inserts the hold; if any leg lacks seats the whole
  // transaction aborts, so a round trip is never half held. Each reservation is a conditional
  // update (FlightsService.reserveSeats), so concurrent requests can never take more seats than
  // are available. Infants take no seat (FLT-12).
  async createHold(
    userId: string,
    dto: CreateFlightHoldDto,
  ): Promise<FlightHoldView> {
    const seatCount = dto.passengerCounts.adults + dto.passengerCounts.children;
    const flights = await this.flightsService.findBookableFlights(
      dto.items.map((item) => item.flightId),
    );

    // Pre-checks for a clear error; the atomic guard is the conditional update below.
    const now = Date.now();
    const legs = [...dto.items]
      .sort((a, b) => directionOrder(a.direction) - directionOrder(b.direction))
      .map((item) => {
        const flight = flights.get(item.flightId);
        if (!flight) throw legNotFound(item.direction, 'flight');
        const cabin = flight.cabins.find((c) => c.id === item.cabinId);
        if (!cabin) throw legNotFound(item.direction, 'cabin');
        if (
          flight.status !== FlightStatus.SCHEDULED ||
          flight.departureUtc.getTime() <= now
        ) {
          throw flightNotBookable(item.direction);
        }
        return { flight, cabinClass: cabin.cabinClass, item };
      });
    if (dto.tripType === TripType.ROUND_TRIP) {
      assertRoundTrip(legs[0].flight, legs[1].flight);
    }

    const items: HoldItem[] = legs.map(({ item, cabinClass }) => ({
      direction: item.direction,
      flightId: new Types.ObjectId(item.flightId),
      cabinId: new Types.ObjectId(item.cabinId),
      cabinClass,
      seatCount,
    }));

    const hold = await withTransaction(this.connection, async (session) => {
      for (const item of items) {
        if (!(await this.flightsService.reserveSeats(item, session))) {
          throw notEnoughSeats(item);
        }
      }
      const [created] = await this.flightHoldModel.create(
        [
          {
            userId: new Types.ObjectId(userId),
            tripType: dto.tripType,
            items,
            passengerCounts: {
              adults: dto.passengerCounts.adults,
              children: dto.passengerCounts.children,
              infants: dto.passengerCounts.infants,
            },
            status: HoldStatus.ACTIVE,
            expiresAt: new Date(Date.now() + FLIGHT_HOLD_MINUTES * 60_000),
          },
        ],
        { session },
      );
      return created.toObject<StoredHold>();
    });

    return toHoldView(hold);
  }

  // FLT-22, SCHEMA §5.2 expiry sweep: every ACTIVE hold past its expiry becomes EXPIRED, its seats
  // are released and a linked Pending Payment booking becomes Expired (GEN-11). Each hold has its
  // own transaction; one that fails is logged and retried on the next sweep.
  async expireDueHolds(now = new Date()): Promise<{ expired: number }> {
    const due = await this.flightHoldModel
      .find({ status: HoldStatus.ACTIVE, expiresAt: { $lte: now } })
      .sort({ expiresAt: 1 })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }[]>()
      .exec();

    let expired = 0;
    for (const { _id } of due) {
      try {
        const outcome = await this.expireHold(_id, now);
        if (!outcome) continue;
        expired++;
        if (outcome.expiredBookingId) {
          // Sent after the commit, so a rolled-back expiry never notifies anyone.
          await this.notifyBookingExpired(
            outcome.userId,
            outcome.expiredBookingId,
          );
        }
      } catch (error) {
        this.logger.error(
          `Could not expire flight hold ${_id.toString()}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return { expired };
  }

  private async expireHold(
    holdId: Types.ObjectId,
    now: Date,
  ): Promise<{
    userId: Types.ObjectId;
    expiredBookingId: Types.ObjectId | null;
  } | null> {
    return withTransaction(this.connection, async (session) => {
      // Conditional on ACTIVE: a hold consumed by payment, or expired by a parallel sweep,
      // is left alone and its seats are not released twice.
      const hold = await this.flightHoldModel
        .findOneAndUpdate(
          { _id: holdId, status: HoldStatus.ACTIVE, expiresAt: { $lte: now } },
          {
            $set: {
              status: HoldStatus.EXPIRED,
              releasedAt: now,
              releaseReason: HoldReleaseReason.EXPIRED,
            },
          },
          { session, returnDocument: 'after' },
        )
        .lean<StoredHold>()
        .exec();
      if (!hold) return null;

      for (const item of hold.items) {
        if (!(await this.flightsService.releaseHeldSeats(item, session))) {
          throw new Error(
            `Cabin ${item.cabinId.toString()} of flight ${item.flightId.toString()} does not hold ${item.seatCount} seat(s)`,
          );
        }
      }

      // GEN-11: Pending Payment -> Expired. A booking already Confirmed is left alone.
      let expiredBookingId: Types.ObjectId | null = null;
      if (hold.bookingId) {
        const { filter, set } = bookingTransition(
          BookingStatus.PENDING_PAYMENT,
          BookingStatus.EXPIRED,
        );
        const result = await this.flightBookingModel
          .updateOne(
            { _id: hold.bookingId, ...filter },
            { $set: set },
            { session },
          )
          .exec();
        if (result.modifiedCount === 1) expiredBookingId = hold.bookingId;
      }
      return { userId: hold.userId, expiredBookingId };
    });
  }

  // GEN-11: Confirmed -> Completed once every segment has arrived. One conditional update: a
  // booking cancelled meanwhile is no longer CONFIRMED and is not touched.
  async completeFinishedBookings(
    now = new Date(),
  ): Promise<{ completed: number }> {
    const { filter, set } = bookingTransition(
      BookingStatus.CONFIRMED,
      BookingStatus.COMPLETED,
    );
    const result = await this.flightBookingModel
      .updateMany(
        {
          ...filter,
          'segments.flightSnapshot.arrivalUtc': { $lte: now },
          segments: {
            $not: { $elemMatch: { 'flightSnapshot.arrivalUtc': { $gt: now } } },
          },
        },
        { $set: { ...set, completedAt: now } },
      )
      .exec();
    return { completed: result.modifiedCount };
  }

  private async notifyBookingExpired(
    userId: Types.ObjectId,
    bookingId: Types.ObjectId,
  ): Promise<void> {
    try {
      await this.notificationsService.notify(userId, {
        type: NotificationType.BOOKING_EXPIRED,
        title: 'Flight booking expired',
        message: `Your flight booking was not paid within ${FLIGHT_HOLD_MINUTES} minutes, so it has expired and the seats were released.`,
        payload: {
          bookingType: BookingType.FLIGHT,
          bookingId: bookingId.toString(),
        },
      });
    } catch (error) {
      // The expiry is already committed; a lost notification must not undo it.
      this.logger.warn(
        `Could not notify user ${userId.toString()} of expired booking ${bookingId.toString()}: ${String(error)}`,
      );
    }
  }

  // ACC-17: read-only admin listing, newest booking first, with the matching total.
  async listForAdmin(
    filter: AdminFlightBookingFilter,
  ): Promise<{ rows: AdminFlightBookingRow[]; total: number }> {
    const query: QueryFilter<FlightBooking> = {};
    if (filter.status) query.status = filter.status;
    if (filter.createdFrom || filter.createdBefore) {
      query.createdAt = {
        ...(filter.createdFrom && { $gte: filter.createdFrom }),
        ...(filter.createdBefore && { $lt: filter.createdBefore }),
      };
    }

    const [rows, total] = await Promise.all([
      this.flightBookingModel
        .find(query)
        .sort({ createdAt: -1, _id: -1 })
        .limit(filter.take)
        .select({
          userId: 1,
          bookingReference: 1,
          'segments.flightSnapshot.airlineId': 1,
          'segments.flightSnapshot.airlineName': 1,
          'segments.flightSnapshot.departureUtc': 1,
          'segments.flightSnapshot.arrivalUtc': 1,
          'priceSnapshot.totalMinor': 1,
          'priceSnapshot.currency': 1,
          status: 1,
          createdAt: 1,
        })
        .lean<StoredAdminFlightBooking[]>()
        .exec(),
      this.flightBookingModel.countDocuments(query).exec(),
    ]);

    return { rows: rows.map(toAdminRow), total };
  }
}
