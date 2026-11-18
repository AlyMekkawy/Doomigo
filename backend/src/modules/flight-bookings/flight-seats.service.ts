import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  NotFoundException,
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
import { BookingStatus, CabinClass } from '../../common/enums/shared.enums';
import { INFANTS_OCCUPY_SEAT } from '../../config/business.constants';
import { FlightsService } from '../flights/flights.service';
import { FlightStatus } from '../flights/flights.enums';
import { SelectSeatDto } from './dto/select-seat.dto';
import {
  FlightCheckoutService,
  isTransientTransactionError,
  pendingAndUnexpired,
} from './flight-checkout.service';
import { PassengerType, TripDirection } from './flight-bookings.enums';
import { FlightBooking } from './schemas/flight-booking.schema';
import { FlightSeatAssignment } from './schemas/flight-seat-assignment.schema';
import { compareSeats, isSeatInCabin, seatLayout } from './seat-map';

// ---------- View ----------

// FLT-28: a booking's seat maps (one per flight) and the seats its passengers have.
export interface BookingSeatsView {
  bookingId: string;
  status: BookingStatus;
  segments: {
    direction: TripDirection;
    flightId: string;
    flightNumber: string;
    cabin: {
      id: string;
      cabinClass: CabinClass;
      capacity: number;
      seatLetters: string;
      rowCount: number;
    };
    // Every seat of this cabin someone holds, this booking's own included, in map order.
    takenSeats: string[];
  }[];
  passengers: {
    id: string;
    fullName: string;
    passengerType: PassengerType;
    seats: { direction: TripDirection; seat: string }[];
  }[];
}

// ---------- Errors ----------

const fieldError = (field: string, message: string) =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    details: { [field]: [message] },
  });

// ACC-11: someone else's booking looks exactly like a missing one.
const bookingNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Booking not found',
  });

const passengerNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Passenger not found on this booking',
  });

const holdExpired = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'HOLD_EXPIRED',
    message:
      "The booking's hold has ended, so it expired and its seats were released",
  });

const seatsLocked = (status: BookingStatus) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'INVALID_STATE_TRANSITION',
    message: `Seats cannot be chosen on a ${status} booking`,
  });

// FLT-30: the same code as booking a flight that is not Scheduled or has departed.
const flightNotBookable = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'FLIGHT_NOT_BOOKABLE',
    message:
      'Seats can no longer be chosen on this flight (it is not Scheduled or has departed)',
  });

const seatTaken = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'SEAT_TAKEN',
    message: 'This seat is already taken; please choose another one',
  });

// The transaction kept conflicting with parallel writes until withTransaction's deadline.
const seatsBusy = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'CONFLICT',
    message:
      'The booking is busy right now; no seat was changed. Please try again.',
  });

const MONGO_DUPLICATE_KEY = 11000;

// A duplicate key on the { flightId, cabinId, seat } unique index: someone else holds the seat.
const isSeatIndexDuplicate = (error: unknown): boolean => {
  const candidate = error as {
    keyPattern?: Record<string, unknown>;
    message?: unknown;
  } | null;
  return (
    (candidate?.keyPattern !== undefined && 'seat' in candidate.keyPattern) ||
    String(candidate?.message).includes('seat_1')
  );
};

// ---------- Stored shapes ----------

interface SeatBooking {
  _id: Types.ObjectId;
  status: BookingStatus;
  holdExpiresAt: Date | null;
  segments: {
    direction: TripDirection;
    flightId: Types.ObjectId;
    cabinId: Types.ObjectId;
    flightSnapshot: { flightNumber: string };
  }[];
  passengers: {
    _id: Types.ObjectId;
    fullName: string;
    passengerType: PassengerType;
  }[];
}

const SEAT_BOOKING_FIELDS = {
  status: 1,
  holdExpiresAt: 1,
  'segments.direction': 1,
  'segments.flightId': 1,
  'segments.cabinId': 1,
  'segments.flightSnapshot.flightNumber': 1,
  'passengers._id': 1,
  'passengers.fullName': 1,
  'passengers.passengerType': 1,
};

interface StoredAssignment {
  flightId: Types.ObjectId;
  passengerId: Types.ObjectId;
  seat: string;
}

// ACC-11: the only filter that finds a booking for a user; every read and write below uses it.
const ownedBy = (userId: string, id: string) => ({
  _id: id,
  userId: new Types.ObjectId(userId),
});

// FLT-28: a Pending Payment booking inside its hold, or a Confirmed one, may choose seats.
const assertSeatsChangeable = (booking: SeatBooking, now: Date): void => {
  if (booking.status === BookingStatus.CONFIRMED) return;
  if (booking.status === BookingStatus.PENDING_PAYMENT) {
    if (booking.holdExpiresAt && booking.holdExpiresAt > now) return;
    throw holdExpired();
  }
  if (booking.status === BookingStatus.EXPIRED) throw holdExpired();
  throw seatsLocked(booking.status);
};

const OUTBOUND_FIRST = (a: { direction: TripDirection }) =>
  a.direction === TripDirection.OUTBOUND ? 0 : 1;

// FLT-28: "The system shall allow seat selection." Seat labels are generated from each cabin's
// class and capacity (seat-map.ts); who holds which seat is recorded in flight_seat_assignments,
// whose unique { flightId, cabinId, seat } index guarantees one holder per seat. Seat selection
// never changes the FLT-22 seat counters: the booking already holds its seats.
@Injectable()
export class FlightSeatsService {
  constructor(
    @InjectModel(FlightSeatAssignment.name)
    private readonly assignmentModel: Model<FlightSeatAssignment>,
    @InjectModel(FlightBooking.name)
    private readonly bookingModel: Model<FlightBooking>,
    @InjectConnection() private readonly connection: Connection,
    private readonly flightsService: FlightsService,
    private readonly checkout: FlightCheckoutService,
  ) {}

  // GET /api/flight-bookings/:id/seats: the owner's booking, in any status. A Pending Payment
  // booking whose hold has ended is expired first (as GET /api/flight-bookings/:id does).
  async getSeats(userId: string, id: string): Promise<BookingSeatsView> {
    await this.assertOwned(userId, id);
    await this.checkout.expireBooking(id);
    return this.view(userId, id);
  }

  // PATCH /api/flight-bookings/:id/seat. One transaction:
  //  1. read the booking and check the status, the flight (direction), the passenger and that
  //     the passenger takes a seat;
  //  2. read the live flight: Scheduled and not departed (FLT-30), and the seat in its cabin;
  //  3. claim the booking with a conditional write (still Pending Payment inside its hold, or
  //     Confirmed), so a parallel expiry, which also writes the booking, conflicts with it;
  //  4. upsert the passenger's assignment for this flight: a new seat is taken and the old one
  //     freed in the same write. If someone holds the new seat, the unique index rejects it, the
  //     transaction aborts, and the passenger keeps the old seat (409 SEAT_TAKEN).
  async selectSeat(
    userId: string,
    id: string,
    dto: SelectSeatDto,
  ): Promise<BookingSeatsView> {
    await this.assertOwned(userId, id);
    await this.checkout.expireBooking(id);

    try {
      await withTransaction(this.connection, async (session) => {
        const now = new Date();
        const booking = await this.bookingModel
          .findOne(ownedBy(userId, id))
          .select(SEAT_BOOKING_FIELDS)
          .session(session)
          .lean<SeatBooking>()
          .exec();
        if (!booking) throw bookingNotFound();
        assertSeatsChangeable(booking, now);

        const segment = booking.segments.find(
          (each) => each.direction === dto.direction,
        );
        if (!segment) {
          throw fieldError(
            'direction',
            `This booking has no ${dto.direction} flight`,
          );
        }
        const passenger = booking.passengers.find(
          (each) => each._id.toString() === dto.passengerId,
        );
        if (!passenger) throw passengerNotFound();
        if (
          !INFANTS_OCCUPY_SEAT &&
          passenger.passengerType === PassengerType.INFANT
        ) {
          throw fieldError(
            'passengerId',
            'Infants occupy no seat, so they cannot choose one (FLT-12(b))',
          );
        }

        const cabin = await this.flightsService.findCabinForSeats(
          segment.flightId.toString(),
          segment.cabinId.toString(),
          session,
        );
        if (
          !cabin ||
          cabin.status !== FlightStatus.SCHEDULED ||
          cabin.departureUtc.getTime() <= now.getTime()
        ) {
          throw flightNotBookable();
        }

        const passengerFlight = {
          bookingId: booking._id,
          passengerId: passenger._id,
          flightId: segment.flightId,
        };
        const current = await this.assignmentModel
          .findOne(passengerFlight)
          .select({ seat: 1 })
          .session(session)
          .lean<{ seat: string }>()
          .exec();
        // The seat the passenger already has: nothing to change.
        if (current?.seat === dto.seat) return;
        if (!isSeatInCabin(dto.seat, cabin.cabinClass, cabin.capacity)) {
          throw fieldError(
            'seat',
            `${dto.seat} is not a seat in this ${cabin.cabinClass} cabin`,
          );
        }

        await this.claimBooking(userId, id, now, session);
        await this.assignmentModel
          .updateOne(
            passengerFlight,
            { $set: { cabinId: segment.cabinId, seat: dto.seat } },
            { upsert: true, runValidators: true, session },
          )
          .exec();
      });
    } catch (error) {
      if ((error as { code?: unknown })?.code === MONGO_DUPLICATE_KEY) {
        // The other unique index (one seat per passenger per flight) can only collide when the
        // same passenger's requests race, which the booking claim serializes: retry.
        throw isSeatIndexDuplicate(error) ? seatTaken() : seatsBusy();
      }
      if (isTransientTransactionError(error)) throw seatsBusy();
      throw error;
    }
    return this.view(userId, id);
  }

  // A transition that releases a booking's seats deletes its assignments in its own transaction
  // (SCHEMA.md §5.8): expiry, FLT-26 and FLT-06 do it in FlightCheckoutService, and an FLT-27
  // change deletes the replaced flight's only (FlightChangeService).
  async releaseForBooking(
    bookingId: Types.ObjectId,
    session: ClientSession,
  ): Promise<void> {
    await this.assignmentModel.deleteMany({ bookingId }, { session }).exec();
  }

  // ---------- Helpers ----------

  private async assertOwned(userId: string, id: string): Promise<void> {
    if (!isValidObjectId(id)) throw bookingNotFound();
    if (!(await this.bookingModel.exists(ownedBy(userId, id)).exec())) {
      throw bookingNotFound();
    }
  }

  // A real write on the booking (updatedAt), conditional on it still accepting seat choices,
  // as claimActiveAirline does for airlines: a parallel expiry writes the same document, so one
  // of the two transactions is retried and sees the other's result.
  private async claimBooking(
    userId: string,
    id: string,
    now: Date,
    session: ClientSession,
  ): Promise<void> {
    const claimed = await this.bookingModel
      .updateOne(
        {
          ...ownedBy(userId, id),
          $or: [pendingAndUnexpired(now), { status: BookingStatus.CONFIRMED }],
        },
        { $set: { updatedAt: now } },
        { session },
      )
      .exec();
    // Unreachable after the checks above (same snapshot, same `now`); kept as a guard.
    if (claimed.matchedCount === 0) throw holdExpired();
  }

  private async view(userId: string, id: string): Promise<BookingSeatsView> {
    const booking = await this.bookingModel
      .findOne(ownedBy(userId, id))
      .select(SEAT_BOOKING_FIELDS)
      .lean<SeatBooking>()
      .exec();
    if (!booking) throw bookingNotFound();

    const [own, segments] = await Promise.all([
      this.assignmentModel
        .find({ bookingId: booking._id })
        .select({ flightId: 1, passengerId: 1, seat: 1 })
        .lean<StoredAssignment[]>()
        .exec(),
      Promise.all(
        booking.segments.map(async (segment) => {
          const cabin = await this.flightsService.findCabinForSeats(
            segment.flightId.toString(),
            segment.cabinId.toString(),
          );
          // Flights and cabins are never deleted (SCHEMA.md §10.2): broken data, not a 404.
          if (!cabin) {
            throw new Error(
              `Flight ${segment.flightId.toString()} has no cabin ${segment.cabinId.toString()}`,
            );
          }
          const taken = await this.assignmentModel
            .find({ flightId: segment.flightId, cabinId: segment.cabinId })
            .select({ seat: 1 })
            .lean<{ seat: string }[]>()
            .exec();
          const layout = seatLayout(cabin.cabinClass, cabin.capacity);
          return {
            direction: segment.direction,
            flightId: segment.flightId.toString(),
            flightNumber: segment.flightSnapshot.flightNumber,
            cabin: {
              id: segment.cabinId.toString(),
              cabinClass: cabin.cabinClass,
              capacity: layout.capacity,
              seatLetters: layout.seatLetters,
              rowCount: layout.rowCount,
            },
            takenSeats: taken.map((each) => each.seat).sort(compareSeats),
          };
        }),
      ),
    ]);

    const directionOf = new Map(
      booking.segments.map((segment) => [
        segment.flightId.toString(),
        segment.direction,
      ]),
    );
    return {
      bookingId: booking._id.toString(),
      status: booking.status,
      segments: [...segments].sort(
        (a, b) => OUTBOUND_FIRST(a) - OUTBOUND_FIRST(b),
      ),
      passengers: booking.passengers.map((passenger) => ({
        id: passenger._id.toString(),
        fullName: passenger.fullName,
        passengerType: passenger.passengerType,
        seats: own
          .filter((each) => each.passengerId.equals(passenger._id))
          .map((each) => ({
            direction: directionOf.get(each.flightId.toString())!,
            seat: each.seat,
          }))
          .sort((a, b) => OUTBOUND_FIRST(a) - OUTBOUND_FIRST(b)),
      })),
    };
  }
}
