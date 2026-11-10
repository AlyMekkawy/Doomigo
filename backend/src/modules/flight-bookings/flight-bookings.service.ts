import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter, Types } from 'mongoose';

import { BookingStatus } from '../../common/enums/shared.enums';
import {
  LocalFlightTime,
  toLocalFlightTime,
} from '../flights/utils/flight-time.util';
import { FlightBooking } from './schemas/flight-booking.schema';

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
  // GEN-06: the first departure in its origin airport's local time, the last arrival in its
  // destination airport's local time (zones from the booking's flight snapshots).
  travelStartLocal: LocalFlightTime;
  travelEndLocal: LocalFlightTime;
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
      originTimeZone: string;
      destinationTimeZone: string;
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
  // The segment that departs first and the one that arrives last (a round trip's two legs).
  const first = snapshots.reduce((a, b) =>
    b.departureUtc.getTime() < a.departureUtc.getTime() ? b : a,
  );
  const last = snapshots.reduce((a, b) =>
    b.arrivalUtc.getTime() > a.arrivalUtc.getTime() ? b : a,
  );

  return {
    id: row._id.toString(),
    userId: row.userId.toString(),
    reference: row.bookingReference ?? null,
    airlines: [...airlines].map(([id, name]) => ({ id, name })),
    travelStart: first.departureUtc,
    travelEnd: last.arrivalUtc,
    travelStartLocal: toLocalFlightTime(
      first.departureUtc,
      first.originTimeZone,
    ),
    travelEndLocal: toLocalFlightTime(
      last.arrivalUtc,
      last.destinationTimeZone,
    ),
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
  constructor(
    @InjectModel(FlightBooking.name)
    private readonly flightBookingModel: Model<FlightBooking>,
  ) {}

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
          'segments.flightSnapshot.originTimeZone': 1,
          'segments.flightSnapshot.destinationTimeZone': 1,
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

  // ACC-15: travelers with a Confirmed booking on a flight of this airline that has not
  // departed yet, to tell them the airline was deactivated. Reads the booking's flight
  // snapshot; no index covers it, which is acceptable for this rare admin action.
  async findUserIdsWithUpcomingFlights(
    airlineId: string,
    now: Date,
  ): Promise<Types.ObjectId[]> {
    return (await this.flightBookingModel
      .distinct('userId', {
        status: BookingStatus.CONFIRMED,
        segments: {
          $elemMatch: {
            'flightSnapshot.airlineId': new Types.ObjectId(airlineId),
            'flightSnapshot.departureUtc': { $gt: now },
          },
        },
      })
      .exec()) as Types.ObjectId[];
  }
}
