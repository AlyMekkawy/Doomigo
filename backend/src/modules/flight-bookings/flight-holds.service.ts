import {
  BadRequestException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import { Connection, Model, Types } from 'mongoose';

import { withTransaction } from '../../common/database/with-transaction';
import { BookingStatus, CabinClass } from '../../common/enums/shared.enums';
import {
  FLIGHT_HOLD_MINUTES,
  HOLD_SWEEP_CRON,
  INFANTS_OCCUPY_SEAT,
} from '../../config/business.constants';
import type { FlightForHold } from '../flights/flights.service';
import { FlightsService } from '../flights/flights.service';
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

export interface FlightHoldView {
  id: string;
  tripType: TripType;
  items: {
    direction: TripDirection;
    flightId: string;
    cabinId: string;
    cabinClass: CabinClass;
    seatCount: number;
  }[];
  passengerCounts: { adults: number; children: number; infants: number };
  status: HoldStatus;
  expiresAt: Date;
}

interface StoredHold {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  tripType: TripType;
  items: {
    direction: TripDirection;
    flightId: Types.ObjectId;
    cabinId: Types.ObjectId;
    cabinClass: CabinClass;
    seatCount: number;
  }[];
  passengerCounts: { adults: number; children: number; infants: number };
  status: HoldStatus;
  expiresAt: Date;
  bookingId: Types.ObjectId | null;
}

const MS_PER_MINUTE = 60_000;

// A flight that does not exist, or whose airline is deactivated (ACC-15: its flights are
// hidden and cannot be booked), looks the same.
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

const invalidRoundTrip = (message: string) =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    details: { items: [message] },
  });

const toView = (hold: StoredHold): FlightHoldView => ({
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
});

// FLT-22: seat holds (SCHEMA.md §5.2). The seats themselves are reserved and released
// through FlightsService, which owns the flights collection.
@Injectable()
export class FlightHoldsService {
  private readonly logger = new Logger(FlightHoldsService.name);

  constructor(
    @InjectModel(FlightHold.name)
    private readonly holdModel: Model<FlightHold>,
    @InjectModel(FlightBooking.name)
    private readonly bookingModel: Model<FlightBooking>,
    @InjectConnection() private readonly connection: Connection,
    private readonly flightsService: FlightsService,
    private readonly notificationsService: NotificationsService,
  ) {}

  // FLT-22: one transaction reserves the seats of every item, then inserts the hold. Any
  // failure (unknown flight, no seats, ...) aborts it, so there is never a partial hold.
  async createHold(
    userId: string,
    dto: CreateFlightHoldDto,
  ): Promise<FlightHoldView> {
    const { adults, children, infants } = dto.passengerCounts;
    const seatCount = adults + children + (INFANTS_OCCUPY_SEAT ? infants : 0);
    // OUTBOUND first, then RETURN.
    const position = (direction: TripDirection) =>
      direction === TripDirection.OUTBOUND ? 0 : 1;
    const requested = [...dto.items].sort(
      (a, b) => position(a.direction) - position(b.direction),
    );

    const hold = await withTransaction(this.connection, async (session) => {
      const now = new Date();
      const flights = await this.flightsService.findFlightsForHold(
        requested.map((item) => item.flightId),
        session,
      );
      const items = requested.map((item) => {
        const flight = flights.get(item.flightId);
        if (!flight || !flight.airlineActive) throw flightNotFound();
        const cabin = flight.cabins.find((each) => each.id === item.cabinId);
        if (!cabin) throw cabinNotFound();
        return { ...item, flight, cabinClass: cabin.cabinClass };
      });
      if (dto.tripType === TripType.ROUND_TRIP) {
        this.assertRoundTrip(items[0].flight, items[1].flight);
      }

      for (const item of items) {
        await this.flightsService.reserveSeats(
          item.flightId,
          item.cabinId,
          seatCount,
          now,
          session,
        );
      }

      const [created] = await this.holdModel.create(
        [
          {
            userId: new Types.ObjectId(userId),
            tripType: dto.tripType,
            items: items.map((item) => ({
              direction: item.direction,
              flightId: new Types.ObjectId(item.flightId),
              cabinId: new Types.ObjectId(item.cabinId),
              cabinClass: item.cabinClass,
              seatCount,
            })),
            passengerCounts: { adults, children, infants },
            status: HoldStatus.ACTIVE,
            expiresAt: new Date(
              now.getTime() + FLIGHT_HOLD_MINUTES * MS_PER_MINUTE,
            ),
          },
        ],
        { session },
      );
      return created.toObject() as unknown as StoredHold;
    });
    return toView(hold);
  }

  // FLT-22 / SCHEMA.md §5.2 expiry, for one hold, in one transaction:
  //  1. ACTIVE -> EXPIRED, conditional on the hold still being ACTIVE and expired. If that
  //     matches nothing, another run (or a payment) got there first: stop, release nothing.
  //  2. Release the seats of every item.
  //  3. A linked PENDING_PAYMENT booking becomes EXPIRED.
  // The BOOKING_EXPIRED notification is sent once that has committed (best effort).
  // Returns whether this call expired the hold.
  async expireHold(holdId: string, now = new Date()): Promise<boolean> {
    const result = await withTransaction(this.connection, async (session) => {
      const hold = await this.holdModel
        .findOneAndUpdate(
          {
            _id: holdId,
            status: HoldStatus.ACTIVE,
            expiresAt: { $lte: now },
          },
          {
            $set: {
              status: HoldStatus.EXPIRED,
              releasedAt: now,
              releaseReason: HoldReleaseReason.EXPIRED,
            },
          },
          { session },
        )
        .lean<StoredHold>()
        .exec();
      if (!hold) return null;

      for (const item of hold.items) {
        await this.flightsService.releaseSeats(
          item.flightId.toString(),
          item.cabinId.toString(),
          item.seatCount,
          session,
        );
      }

      let expiredBooking: {
        _id: Types.ObjectId;
        userId: Types.ObjectId;
      } | null = null;
      if (hold.bookingId) {
        expiredBooking = await this.bookingModel
          .findOneAndUpdate(
            { _id: hold.bookingId, status: BookingStatus.PENDING_PAYMENT },
            { $set: { status: BookingStatus.EXPIRED } },
            { session },
          )
          .select({ userId: 1 })
          .lean<{ _id: Types.ObjectId; userId: Types.ObjectId }>()
          .exec();
      }
      return { expiredBooking };
    });
    if (!result) return false;

    if (result.expiredBooking) {
      try {
        await this.notificationsService.notify(result.expiredBooking.userId, {
          type: NotificationType.BOOKING_EXPIRED,
          title: 'Booking expired',
          message:
            'Your flight booking was not paid within the hold time, so it has expired and its seats were released.',
          payload: {
            bookingType: BookingType.FLIGHT,
            bookingId: result.expiredBooking._id.toString(),
          },
        });
      } catch (error) {
        this.logger.error(
          `Flight booking ${result.expiredBooking._id.toString()} expired, but its notification failed`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return true;
  }

  // FLT-22: releases every hold that has expired. Each hold has its own transaction, so one
  // failure does not stop the others; running it twice (or in parallel) releases each hold
  // once, because expireHold only acts on ACTIVE holds. Returns how many it expired.
  async sweepExpiredHolds(now = new Date()): Promise<number> {
    const due = await this.holdModel
      .find({ status: HoldStatus.ACTIVE, expiresAt: { $lte: now } })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }[]>()
      .exec();
    let expired = 0;
    for (const { _id } of due) {
      try {
        if (await this.expireHold(_id.toString(), now)) expired += 1;
      } catch (error) {
        this.logger.error(
          `Flight hold ${_id.toString()} could not be expired`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return expired;
  }

  // HOLD_SWEEP_CRON (every minute). Only scheduled when ScheduleModule is registered, which
  // AppModule skips in tests; tests call sweepExpiredHolds directly.
  @Cron(HOLD_SWEEP_CRON)
  async runScheduledSweep(): Promise<void> {
    await this.sweepExpiredHolds();
  }

  // SCHEMA.md §5.2: the return leaves from the outbound's destination, goes back to its
  // origin, and departs after the outbound arrives.
  private assertRoundTrip(
    outbound: FlightForHold,
    inbound: FlightForHold,
  ): void {
    if (
      inbound.originAirportId !== outbound.destinationAirportId ||
      inbound.destinationAirportId !== outbound.originAirportId
    ) {
      throw invalidRoundTrip(
        "The return flight must go from the outbound's destination back to its origin",
      );
    }
    if (inbound.departureUtc.getTime() <= outbound.arrivalUtc.getTime()) {
      throw invalidRoundTrip(
        'The return flight must depart after the outbound flight arrives',
      );
    }
  }
}
