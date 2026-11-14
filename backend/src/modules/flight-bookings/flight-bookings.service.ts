import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter, Types, isValidObjectId } from 'mongoose';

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

export interface AdminAnalyticsFilter {
  createdFrom?: Date;
  createdBefore?: Date;
  status?: BookingStatus;
  providerId?: string;
}

export interface AirlineAnalyticsRow {
  airlineId: string;
  airlineName: string;
  totalBookings: number;
  confirmedBookings: number;
  cancelledBookings: number;
  pendingBookings: number;
  revenueMinor: number;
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

  // BON-01: bookings count and revenue per airline over a selected period.
  async getAnalytics(
    filter: AdminAnalyticsFilter,
  ): Promise<Map<string, AirlineAnalyticsRow>> {
    const query: QueryFilter<FlightBooking> = {};
    if (filter.status) query.status = filter.status;
    if (filter.createdFrom || filter.createdBefore) {
      query.createdAt = {
        ...(filter.createdFrom && { $gte: filter.createdFrom }),
        ...(filter.createdBefore && { $lt: filter.createdBefore }),
      };
    }
    if (filter.providerId && isValidObjectId(filter.providerId)) {
      query['segments.flightSnapshot.airlineId'] = new Types.ObjectId(
        filter.providerId,
      );
    }

    const bookings = await this.flightBookingModel
      .find(query)
      .select({
        status: 1,
        'priceSnapshot.totalMinor': 1,
        'priceSnapshot.lines.direction': 1,
        'priceSnapshot.lines.totalMinor': 1,
        'segments.direction': 1,
        'segments.flightSnapshot.airlineId': 1,
        'segments.flightSnapshot.airlineName': 1,
      })
      .lean<{
        _id: Types.ObjectId;
        status: BookingStatus;
        priceSnapshot: {
          totalMinor: number;
          lines?: { direction?: string; totalMinor?: number }[];
        };
        segments: {
          direction: string;
          flightSnapshot: { airlineId: Types.ObjectId; airlineName: string };
        }[];
      }[]>()
      .exec();

    const map = new Map<string, AirlineAnalyticsRow>();

    const getOrCreate = (
      airlineId: string,
      airlineName: string,
    ): AirlineAnalyticsRow => {
      let entry = map.get(airlineId);
      if (!entry) {
        entry = {
          airlineId,
          airlineName,
          totalBookings: 0,
          confirmedBookings: 0,
          cancelledBookings: 0,
          pendingBookings: 0,
          revenueMinor: 0,
        };
        map.set(airlineId, entry);
      }
      return entry;
    };

    for (const booking of bookings) {
      if (!booking.segments || booking.segments.length === 0) continue;

      const isPaid =
        booking.status === BookingStatus.CONFIRMED ||
        booking.status === BookingStatus.COMPLETED;
      const isCancelled = booking.status === BookingStatus.CANCELLED;
      const isPending = booking.status === BookingStatus.PENDING_PAYMENT;

      // Group segments by airlineId
      const airlineSegments = new Map<
        string,
        { airlineName: string; directions: Set<string> }
      >();
      for (const seg of booking.segments) {
        const aId = seg.flightSnapshot.airlineId.toString();
        let existing = airlineSegments.get(aId);
        if (!existing) {
          existing = {
            airlineName: seg.flightSnapshot.airlineName,
            directions: new Set(),
          };
          airlineSegments.set(aId, existing);
        }
        existing.directions.add(seg.direction);
      }

      // If filter.providerId was requested, only attribute for that provider
      const targetAirlines = filter.providerId
        ? [...airlineSegments.entries()].filter(
            ([id]) => id === filter.providerId,
          )
        : [...airlineSegments.entries()];

      if (airlineSegments.size === 1) {
        const [aId, { airlineName }] = [...airlineSegments.entries()][0];
        if (!filter.providerId || aId === filter.providerId) {
          const row = getOrCreate(aId, airlineName);
          row.totalBookings += 1;
          if (isPaid) {
            row.confirmedBookings += 1;
            row.revenueMinor += booking.priceSnapshot.totalMinor;
          } else if (filter.status) {
            row.revenueMinor += booking.priceSnapshot.totalMinor;
          }
          if (isCancelled) row.cancelledBookings += 1;
          if (isPending) row.pendingBookings += 1;
        }
      } else {
        const lines = booking.priceSnapshot.lines ?? [];
        for (const [aId, { airlineName, directions }] of targetAirlines) {
          const row = getOrCreate(aId, airlineName);
          row.totalBookings += 1;
          if (isCancelled) row.cancelledBookings += 1;
          if (isPending) row.pendingBookings += 1;

          let airlineRevenue = 0;
          if (lines.length > 0) {
            airlineRevenue = lines
              .filter((l) => l.direction && directions.has(l.direction))
              .reduce((sum, l) => sum + (l.totalMinor ?? 0), 0);
          } else {
            airlineRevenue = Math.round(
              booking.priceSnapshot.totalMinor / airlineSegments.size,
            );
          }

          if (isPaid) {
            row.confirmedBookings += 1;
            row.revenueMinor += airlineRevenue;
          } else if (filter.status) {
            row.revenueMinor += airlineRevenue;
          }
        }
      }
    }

    return map;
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
