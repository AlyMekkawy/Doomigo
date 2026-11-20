import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter, Types, isValidObjectId } from 'mongoose';

import {
  type BookingAnalyticsCounts,
  type BookingAnalyticsFilter,
  countersGroup,
  emptyCounts,
  keptRevenueExpr,
  periodMatch,
} from '../../common/booking/booking-analytics';
import type { LinkableBooking } from '../../common/booking/linkable-booking';
import { BookingStatus } from '../../common/enums/shared.enums';
import {
  LocalFlightTime,
  toLocalFlightTime,
  utcToLocalDateTime,
} from '../flights/utils/flight-time.util';
import { FlightsService } from '../flights/flights.service';
import { TripDirection } from './flight-bookings.enums';
import { FlightBooking } from './schemas/flight-booking.schema';

interface StoredLinkableFlightBooking {
  _id: Types.ObjectId;
  status: BookingStatus;
  bookingReference: string | null;
  segments: {
    direction: TripDirection;
    flightId: Types.ObjectId;
    flightSnapshot: {
      flightNumber: string;
      originCode: string;
      destinationCode: string;
      originTimeZone: string;
      departureUtc: Date;
    };
  }[];
  priceSnapshot: { totalMinor: number; currency: string };
  refundDueMinor?: number | null;
}

const outboundFirst = (row: StoredLinkableFlightBooking) =>
  [...row.segments].sort((a, b) =>
    a.direction === b.direction
      ? 0
      : a.direction === TripDirection.OUTBOUND
        ? -1
        : 1,
  );

/**
 * ITN-27: a flight booking belongs on the day its outbound flight departs, in the origin
 * airport's local time (GEN-06): a 23:30 departure from Cairo is that Cairo date, whatever UTC
 * says. `liveDepartureUtc` is the flight's current departure (FLT-05 may have moved it since the
 * booking snapshotted it); without it, the snapshot's.
 */
export const toLinkableFlightBooking = (
  row: StoredLinkableFlightBooking,
  liveDepartureUtc?: Date,
): LinkableBooking => {
  const ordered = outboundFirst(row);
  const outbound = ordered[0].flightSnapshot;
  return {
    id: row._id.toString(),
    status: row.status,
    bookingReference: row.bookingReference ?? null,
    date: utcToLocalDateTime(
      liveDepartureUtc ?? outbound.departureUtc,
      outbound.originTimeZone,
    ).slice(0, 10),
    label: ordered
      .map(
        ({ flightSnapshot: f }) =>
          `${f.flightNumber} ${f.originCode}-${f.destinationCode}`,
      )
      .join(', '),
    totalMinor: row.priceSnapshot.totalMinor,
    refundDueMinor: row.refundDueMinor ?? null,
    currency: row.priceSnapshot.currency,
  };
};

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
    private readonly flightsService: FlightsService,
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

  // BON-01: bookings and revenue per airline over a period, counted by the database (no booking
  // is loaded). A booking whose flights belong to two airlines (a round trip) counts once for
  // each, and each gets its part of the revenue: the price lines of its own directions (every
  // line carries one), scaled by what was kept for a cancelled booking and rounded per airline.
  // `totals` counts every matching booking once, with its whole revenue (keptRevenueExpr).
  async getAnalytics(filter: BookingAnalyticsFilter): Promise<{
    byAirline: Map<string, BookingAnalyticsCounts & { airlineName: string }>;
    totals: BookingAnalyticsCounts;
  }> {
    const match: Record<string, unknown> = { ...periodMatch(filter) };
    if (filter.status) match.status = filter.status;
    let airlineId: Types.ObjectId | null = null;
    if (filter.providerId) {
      if (!isValidObjectId(filter.providerId)) {
        return { byAirline: new Map(), totals: emptyCounts() };
      }
      airlineId = new Types.ObjectId(filter.providerId);
      match['segments.flightSnapshot.airlineId'] = airlineId;
    }

    const [result] = await this.flightBookingModel
      .aggregate<{
        byAirline: (BookingAnalyticsCounts & {
          _id: Types.ObjectId;
          airlineName: string;
        })[];
        totals: BookingAnalyticsCounts[];
      }>([
        { $match: match },
        {
          $addFields: {
            keptMinor: keptRevenueExpr,
            airlineCount: {
              $size: { $setUnion: ['$segments.flightSnapshot.airlineId', []] },
            },
          },
        },
        {
          $facet: {
            totals: [
              {
                $group: {
                  _id: null,
                  ...countersGroup('$status', '$keptMinor'),
                },
              },
            ],
            byAirline: [
              { $unwind: '$segments' },
              // One row per (booking, airline), with the directions that airline flies.
              {
                $group: {
                  _id: {
                    booking: '$_id',
                    airline: '$segments.flightSnapshot.airlineId',
                  },
                  airlineName: {
                    $first: '$segments.flightSnapshot.airlineName',
                  },
                  directions: { $addToSet: '$segments.direction' },
                  status: { $first: '$status' },
                  totalMinor: { $first: '$priceSnapshot.totalMinor' },
                  keptMinor: { $first: '$keptMinor' },
                  lines: { $first: '$priceSnapshot.lines' },
                  airlineCount: { $first: '$airlineCount' },
                },
              },
              ...(airlineId ? [{ $match: { '_id.airline': airlineId } }] : []),
              // The airline's part of the price: all of it when it flies the whole booking,
              // otherwise the price lines of its own directions.
              {
                $addFields: {
                  shareMinor: {
                    $cond: [
                      { $eq: ['$airlineCount', 1] },
                      '$totalMinor',
                      {
                        $sum: {
                          $map: {
                            input: {
                              $filter: {
                                input: '$lines',
                                cond: {
                                  $in: ['$$this.direction', '$directions'],
                                },
                              },
                            },
                            in: '$$this.totalMinor',
                          },
                        },
                      },
                    ],
                  },
                },
              },
              {
                $addFields: {
                  revenueMinor: {
                    $cond: [
                      { $gt: ['$totalMinor', 0] },
                      {
                        $toLong: {
                          $round: [
                            {
                              $divide: [
                                { $multiply: ['$keptMinor', '$shareMinor'] },
                                '$totalMinor',
                              ],
                            },
                            0,
                          ],
                        },
                      },
                      0,
                    ],
                  },
                },
              },
              {
                $group: {
                  _id: '$_id.airline',
                  airlineName: { $last: '$airlineName' },
                  ...countersGroup('$status', '$revenueMinor'),
                },
              },
            ],
          },
        },
      ])
      .exec();

    const counts = (row: BookingAnalyticsCounts): BookingAnalyticsCounts => ({
      totalBookings: row.totalBookings,
      paidBookings: row.paidBookings,
      cancelledBookings: row.cancelledBookings,
      pendingBookings: row.pendingBookings,
      revenueMinor: Number(row.revenueMinor),
    });
    return {
      byAirline: new Map(
        result.byAirline.map((row) => [
          row._id.toString(),
          { ...counts(row), airlineName: row.airlineName },
        ]),
      ),
      totals: result.totals[0] ? counts(result.totals[0]) : emptyCounts(),
    };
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

  // ITN-27: the caller's own bookings among `ids`, for an itinerary to link and show. Read
  // only; anyone else's booking is simply not returned (ACC-11), nor are unknown or malformed ids.
  async findForItinerary(
    userId: string,
    ids: string[],
  ): Promise<LinkableBooking[]> {
    const validIds = [...new Set(ids)].filter((id) => isValidObjectId(id));
    if (validIds.length === 0 || !isValidObjectId(userId)) return [];

    const rows = await this.flightBookingModel
      .find({ _id: { $in: validIds }, userId })
      .select({
        status: 1,
        bookingReference: 1,
        'segments.direction': 1,
        'segments.flightId': 1,
        'segments.flightSnapshot.flightNumber': 1,
        'segments.flightSnapshot.originCode': 1,
        'segments.flightSnapshot.destinationCode': 1,
        'segments.flightSnapshot.originTimeZone': 1,
        'segments.flightSnapshot.departureUtc': 1,
        'priceSnapshot.totalMinor': 1,
        'priceSnapshot.currency': 1,
        refundDueMinor: 1,
      })
      .lean<StoredLinkableFlightBooking[]>()
      .exec();
    if (rows.length === 0) return [];

    // The outbound flights as they are now, in one query (an airport's zone never changes).
    const outboundIds = rows.map((row) =>
      outboundFirst(row)[0].flightId.toString(),
    );
    const live = await this.flightsService.findFlightTimes(outboundIds);
    return rows.map((row, index) =>
      toLinkableFlightBooking(row, live.get(outboundIds[index])?.departureUtc),
    );
  }
}
