import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { BookingStatus, CabinClass } from '../../common/enums/shared.enums';
import { FlightsService } from '../flights/flights.service';
import type { FlightResponse } from '../flights/flights.service';
import {
  AIRLINE_VISIBLE_STATUSES,
  ListFlightBookingsForAirlineQueryDto,
} from './dto/list-flight-bookings-for-airline-query.dto';
import {
  FlightCancelledBy,
  PassengerType,
  TripDirection,
} from './flight-bookings.enums';
import { toCsv } from './passenger-list-csv';
import { FlightBooking } from './schemas/flight-booking.schema';
import { FlightSeatAssignment } from './schemas/flight-seat-assignment.schema';
import { compareSeats } from './seat-map';

// FLT-29: one booking as the airline sees it on one of its flights: the reference, the
// passengers (names, with their seat on this flight), the cabin and the status. A round trip
// shows the leg on this flight.
export interface AirlineFlightBookingRow {
  id: string;
  bookingReference: string | null;
  status: BookingStatus;
  direction: TripDirection;
  cabin: { id: string; cabinClass: CabinClass };
  passengers: {
    id: string;
    fullName: string;
    passengerType: PassengerType;
    // FLT-28: null when none was chosen, for an infant (no seat), or once cancelled (a
    // cancellation releases the seats).
    seat: string | null;
    ticketNumber: string | null;
  }[];
  confirmedAt: Date | null;
  cancelledAt: Date | null;
  cancelledBy: FlightCancelledBy | null;
}

// FLT-29: "see seats remaining per category".
export interface CabinSeatsRemaining {
  cabinId: string;
  cabinClass: CabinClass;
  capacity: number;
  seatsRemaining: number;
}

export interface AirlineFlightBookingsView extends Paginated<AirlineFlightBookingRow> {
  flight: FlightResponse;
  seatsRemaining: CabinSeatsRemaining[];
}

interface StoredRow {
  _id: Types.ObjectId;
  bookingReference?: string | null;
  status: BookingStatus;
  segments: {
    direction: TripDirection;
    flightId: Types.ObjectId;
    cabinId: Types.ObjectId;
    cabinClass: CabinClass;
  }[];
  passengers: {
    _id: Types.ObjectId;
    fullName: string;
    passengerType: PassengerType;
    ticketNumber?: string | null;
  }[];
  confirmedAt?: Date | null;
  cancelledAt?: Date | null;
  cancelledBy?: FlightCancelledBy | null;
}

const ROW_FIELDS = {
  bookingReference: 1,
  status: 1,
  'segments.direction': 1,
  'segments.flightId': 1,
  'segments.cabinId': 1,
  'segments.cabinClass': 1,
  'passengers._id': 1,
  'passengers.fullName': 1,
  'passengers.passengerType': 1,
  'passengers.ticketNumber': 1,
  confirmedAt: 1,
  cancelledAt: 1,
  cancelledBy: 1,
} as const;

// Who flies: the passenger list holds Confirmed (and Completed) bookings, never Cancelled ones.
const FLYING_STATUSES = [BookingStatus.CONFIRMED, BookingStatus.COMPLETED];

const CSV_HEADER = [
  'Booking reference',
  'Passenger name',
  'Passenger type',
  'Cabin',
  'Seat',
  'Ticket number',
];

const seatKey = (bookingId: Types.ObjectId, passengerId: Types.ObjectId) =>
  `${bookingId.toString()}:${passengerId.toString()}`;

// FLT-29: an airline moderator's view of one of their flights: its bookings, the seats remaining
// per cabin, and the passenger list as CSV. The bookings and seats belong to this module; the
// flight and its ownership check (ACC-11: the moderator's own airline) to FlightsService.
@Injectable()
export class FlightManifestService {
  constructor(
    @InjectModel(FlightBooking.name)
    private readonly bookingModel: Model<FlightBooking>,
    @InjectModel(FlightSeatAssignment.name)
    private readonly seatAssignmentModel: Model<FlightSeatAssignment>,
    private readonly flightsService: FlightsService,
  ) {}

  // FLT-29: "view, per flight, its bookings (reference, passenger names, cabin, seats and status:
  // Confirmed or Cancelled), see seats remaining per category". Oldest booking first, paginated.
  async listForFlight(
    flightId: string,
    moderatorUserId: string,
    { status, page, limit }: ListFlightBookingsForAirlineQueryDto,
  ): Promise<AirlineFlightBookingsView> {
    const flight = await this.flightsService.getOwnedFlight(
      flightId,
      moderatorUserId,
    );
    const flightObjectId = new Types.ObjectId(flight.id);
    const query = {
      'segments.flightId': flightObjectId,
      status: status ?? { $in: [...AIRLINE_VISIBLE_STATUSES] },
    };
    const [rows, total] = await Promise.all([
      this.bookingModel
        .find(query)
        .sort({ createdAt: 1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .select(ROW_FIELDS)
        .lean<StoredRow[]>()
        .exec(),
      this.bookingModel.countDocuments(query).exec(),
    ]);
    const seats = await this.seatsOf(flightObjectId, rows);

    return {
      flight,
      seatsRemaining: flight.cabins.map((cabin) => ({
        cabinId: cabin.id,
        cabinClass: cabin.cabinClass,
        capacity: cabin.capacity,
        seatsRemaining: cabin.seatsAvailable,
      })),
      items: rows.map((row) => toRow(row, flightObjectId, seats)),
      page,
      limit,
      total,
    };
  }

  // FLT-29: "export the passenger list as CSV": every passenger of the flight's Confirmed (and
  // Completed) bookings, in seat order (no seat last), then by reference and name. Not paginated:
  // a flight's list is bounded by its seats.
  async exportPassengers(
    flightId: string,
    moderatorUserId: string,
  ): Promise<{ fileName: string; csv: Buffer }> {
    const flight = await this.flightsService.getOwnedFlight(
      flightId,
      moderatorUserId,
    );
    const flightObjectId = new Types.ObjectId(flight.id);
    const rows = await this.bookingModel
      .find({
        'segments.flightId': flightObjectId,
        status: { $in: FLYING_STATUSES },
      })
      .select(ROW_FIELDS)
      .lean<StoredRow[]>()
      .exec();
    const seats = await this.seatsOf(flightObjectId, rows);

    const passengers = rows
      .map((row) => toRow(row, flightObjectId, seats))
      .flatMap((row) => row.passengers.map((passenger) => ({ row, passenger })))
      .sort(
        (a, b) =>
          bySeat(a.passenger.seat, b.passenger.seat) ||
          (a.row.bookingReference ?? '').localeCompare(
            b.row.bookingReference ?? '',
          ) ||
          a.passenger.fullName.localeCompare(b.passenger.fullName),
      );
    const csv = toCsv(
      CSV_HEADER,
      passengers.map(({ row, passenger }) => [
        row.bookingReference ?? '',
        passenger.fullName,
        passenger.passengerType,
        row.cabin.cabinClass,
        passenger.seat ?? '',
        passenger.ticketNumber ?? '',
      ]),
    );
    const name = flight.flightNumber.replace(/[^A-Za-z0-9]/g, '');
    return {
      fileName: `passengers-${name}-${flight.departureLocalDate}.csv`,
      csv: Buffer.from(csv, 'utf8'),
    };
  }

  // FLT-28: the seat each passenger of these bookings holds on this flight.
  private async seatsOf(
    flightId: Types.ObjectId,
    rows: StoredRow[],
  ): Promise<Map<string, string>> {
    if (rows.length === 0) return new Map();
    const assignments = await this.seatAssignmentModel
      .find({ flightId, bookingId: { $in: rows.map((row) => row._id) } })
      .select({ bookingId: 1, passengerId: 1, seat: 1 })
      .lean<
        {
          bookingId: Types.ObjectId;
          passengerId: Types.ObjectId;
          seat: string;
        }[]
      >()
      .exec();
    return new Map(
      assignments.map((a) => [seatKey(a.bookingId, a.passengerId), a.seat]),
    );
  }
}

// Seats in map order; passengers without one last.
const bySeat = (a: string | null, b: string | null): number =>
  a && b ? compareSeats(a, b) : a ? -1 : b ? 1 : 0;

const toRow = (
  row: StoredRow,
  flightId: Types.ObjectId,
  seats: Map<string, string>,
): AirlineFlightBookingRow => {
  // The leg on this flight (the query only returns bookings that have one).
  const segment =
    row.segments.find((s) => s.flightId.equals(flightId)) ?? row.segments[0];
  return {
    id: row._id.toString(),
    bookingReference: row.bookingReference ?? null,
    status: row.status,
    direction: segment.direction,
    cabin: { id: segment.cabinId.toString(), cabinClass: segment.cabinClass },
    passengers: row.passengers.map((passenger) => ({
      id: passenger._id.toString(),
      fullName: passenger.fullName,
      passengerType: passenger.passengerType,
      seat: seats.get(seatKey(row._id, passenger._id)) ?? null,
      ticketNumber: passenger.ticketNumber ?? null,
    })),
    confirmedAt: row.confirmedAt ?? null,
    cancelledAt: row.cancelledAt ?? null,
    cancelledBy: row.cancelledBy ?? null,
  };
};
