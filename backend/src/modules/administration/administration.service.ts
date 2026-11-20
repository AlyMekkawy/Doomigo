import { BadRequestException, HttpStatus, Injectable } from '@nestjs/common';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { BookingStatus } from '../../common/enums/shared.enums';
import {
  type BookingAnalyticsCounts,
  type BookingAnalyticsFilter,
  emptyCounts,
} from '../../common/booking/booking-analytics';
import {
  MAX_ADMIN_BOOKINGS_WINDOW,
  getBookingCurrency,
} from '../../config/business.constants';
import {
  AdminFlightBookingRow,
  FlightBookingsService,
} from '../flight-bookings/flight-bookings.service';
import { FlightsService } from '../flights/flights.service';
import {
  AdminHotelBookingRow,
  HotelBookingsService,
} from '../hotel-bookings/hotel-bookings.service';
import { HotelsService } from '../hotels/hotels.service';
import { ProviderType } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { AdminBookingType } from './administration.enums';
import { AdminAnalyticsQueryDto } from './dto/admin-analytics-query.dto';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ListAdminBookingsInput {
  page: number;
  limit: number;
  type?: AdminBookingType;
  status?: BookingStatus;
  from?: string; // YYYY-MM-DD, inclusive
  to?: string; // YYYY-MM-DD, inclusive
}

// ACC-17: one row of the admin booking list.
export interface AdminBookingListItem {
  id: string;
  type: AdminBookingType;
  reference: string | null;
  user: { id: string; name: string; email: string } | null;
  providers: { id: string; name: string }[];
  travelStart: string; // flight: first departure instant (ISO); hotel: check-in date
  travelEnd: string; // flight: last arrival instant (ISO); hotel: check-out date
  amount: { totalMinor: number; currency: string };
  status: BookingStatus;
  bookedAt: Date;
  // GEN-06, flight bookings only: travelStart in the first origin airport's local time and
  // travelEnd in the last destination airport's local time (YYYY-MM-DDTHH:mm, IANA zone,
  // ±HH:mm offset). Hotel dates are already local to the hotel.
  travelStartLocal?: string;
  travelStartTimeZone?: string;
  travelStartUtcOffset?: string;
  travelEndLocal?: string;
  travelEndTimeZone?: string;
  travelEndUtcOffset?: string;
}

// BON-01: one provider's analytics entry
export interface ProviderAnalyticsItem {
  providerId: string;
  providerName: string;
  providerType: ProviderType;
  totalBookings: number;
  paidBookings: number;
  cancelledBookings: number;
  pendingBookings: number;
  revenue: {
    totalMinor: number;
    currency: string;
  };
}

// BON-01: overall summary across all providers in the selected period
export interface AdminAnalyticsSummary {
  totalBookings: number;
  paidBookings: number;
  cancelledBookings: number;
  pendingBookings: number;
  totalRevenue: {
    totalMinor: number;
    currency: string;
  };
}

// BON-01: response of GET /api/admin/analytics (GEN-05: extends Paginated)
export interface AdminAnalyticsResponse
  extends Paginated<ProviderAnalyticsItem> {
  period: {
    from: string | null;
    to: string | null;
  };
  summary: AdminAnalyticsSummary;
}

type MergedRow =
  | { type: AdminBookingType.FLIGHT; row: AdminFlightBookingRow }
  | { type: AdminBookingType.HOTEL; row: AdminHotelBookingRow };

// Newest booking first; ids break ties the same way each collection sorts (_id desc).
const newestFirst = (a: MergedRow, b: MergedRow): number =>
  b.row.createdAt.getTime() - a.row.createdAt.getTime() ||
  (b.row.id > a.row.id ? 1 : b.row.id < a.row.id ? -1 : 0);

@Injectable()
export class AdministrationService {
  constructor(
    private readonly flightBookingsService: FlightBookingsService,
    private readonly hotelBookingsService: HotelBookingsService,
    private readonly hotelsService: HotelsService,
    private readonly flightsService: FlightsService,
    private readonly usersService: UsersService,
  ) {}

  // ACC-17: read-only list of every flight and hotel booking, newest first.
  // Each owning module returns its newest page*limit rows; they are merged here and
  // the requested page is sliced out. Deep pages therefore read more rows, which is
  // acceptable for an admin view and keeps each collection behind its own module.
  async listBookings(
    input: ListAdminBookingsInput,
  ): Promise<Paginated<AdminBookingListItem>> {
    // Very deep pages would load whole collections into memory; narrow the filters instead.
    if (input.page * input.limit > MAX_ADMIN_BOOKINGS_WINDOW) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: {
          page: [
            `page × limit must be at most ${MAX_ADMIN_BOOKINGS_WINDOW}; narrow the filters to reach older bookings`,
          ],
        },
      });
    }

    const filter = {
      status: input.status,
      createdFrom: input.from ? new Date(`${input.from}T00:00:00.000Z`) : undefined,
      createdBefore: input.to
        ? new Date(Date.parse(`${input.to}T00:00:00.000Z`) + DAY_MS)
        : undefined,
      take: input.page * input.limit,
    };
    const empty = { rows: [], total: 0 };
    const wants = (type: AdminBookingType) => !input.type || input.type === type;

    const [flights, hotels] = await Promise.all([
      wants(AdminBookingType.FLIGHT)
        ? this.flightBookingsService.listForAdmin(filter)
        : empty,
      wants(AdminBookingType.HOTEL)
        ? this.hotelBookingsService.listForAdmin(filter)
        : empty,
    ]);

    const start = (input.page - 1) * input.limit;
    const pageRows: MergedRow[] = [
      ...flights.rows.map((row) => ({ type: AdminBookingType.FLIGHT as const, row })),
      ...hotels.rows.map((row) => ({ type: AdminBookingType.HOTEL as const, row })),
    ]
      .sort(newestFirst)
      .slice(start, start + input.limit);

    const hotelIds = pageRows.flatMap((r) =>
      r.type === AdminBookingType.HOTEL ? [r.row.hotelId] : [],
    );
    const [users, hotelNames] = await Promise.all([
      pageRows.length
        ? this.usersService.findSummariesByIds(pageRows.map((r) => r.row.userId))
        : new Map<string, { name: string; email: string }>(),
      hotelIds.length
        ? this.hotelsService.findNamesByIds(hotelIds)
        : new Map<string, string>(),
    ]);

    return {
      items: pageRows.map((merged) => {
        const { row } = merged;
        const user = users.get(row.userId);
        const common = {
          id: row.id,
          type: merged.type,
          reference: row.reference,
          user: user ? { id: row.userId, ...user } : null,
          amount: row.amount,
          status: row.status,
          bookedAt: row.createdAt,
        };
        return merged.type === AdminBookingType.FLIGHT
          ? {
              ...common,
              providers: merged.row.airlines,
              travelStart: merged.row.travelStart.toISOString(),
              travelEnd: merged.row.travelEnd.toISOString(),
              travelStartLocal: merged.row.travelStartLocal.local,
              travelStartTimeZone: merged.row.travelStartLocal.timeZone,
              travelStartUtcOffset: merged.row.travelStartLocal.utcOffset,
              travelEndLocal: merged.row.travelEndLocal.local,
              travelEndTimeZone: merged.row.travelEndLocal.timeZone,
              travelEndUtcOffset: merged.row.travelEndLocal.utcOffset,
            }
          : {
              ...common,
              providers: [
                {
                  id: merged.row.hotelId,
                  name: hotelNames.get(merged.row.hotelId) ?? '',
                },
              ],
              travelStart: merged.row.checkInDate,
              travelEnd: merged.row.checkOutDate,
            };
      }),
      page: input.page,
      limit: input.limit,
      total: flights.total + hotels.total,
    };
  }

  // BON-01: bookings and revenue per provider over a period (inclusive UTC days). A booking is
  // dated by when it was paid, else when it was made; revenue is what was paid and kept
  // (booking-analytics.ts). Every active provider is listed, with zeros when it had no bookings;
  // a deactivated one appears when it had bookings in the period.
  async getAnalytics(
    query: AdminAnalyticsQueryDto,
  ): Promise<AdminAnalyticsResponse> {
    const filter: BookingAnalyticsFilter = {
      status: query.status,
      periodFrom: query.from
        ? new Date(`${query.from}T00:00:00.000Z`)
        : undefined,
      periodBefore: query.to
        ? new Date(Date.parse(`${query.to}T00:00:00.000Z`) + DAY_MS)
        : undefined,
      providerId: query.providerId,
    };
    const currency = getBookingCurrency();
    const wantsAirlines = !query.type || query.type === ProviderType.AIRLINE;
    const wantsHotels = !query.type || query.type === ProviderType.HOTEL;

    const [airlines, hotels, flightStats, hotelStats] = await Promise.all([
      wantsAirlines ? this.flightsService.findAllSummaries() : [],
      wantsHotels ? this.hotelsService.findAllSummaries() : [],
      wantsAirlines ? this.flightBookingsService.getAnalytics(filter) : null,
      wantsHotels ? this.hotelBookingsService.getAnalytics(filter) : null,
    ]);

    const item = (
      providerId: string,
      providerName: string,
      providerType: ProviderType,
      counts: BookingAnalyticsCounts = emptyCounts(),
    ): ProviderAnalyticsItem => ({
      providerId,
      providerName,
      providerType,
      totalBookings: counts.totalBookings,
      paidBookings: counts.paidBookings,
      cancelledBookings: counts.cancelledBookings,
      pendingBookings: counts.pendingBookings,
      revenue: { totalMinor: counts.revenueMinor, currency },
    });
    const wanted = (id: string) => !query.providerId || id === query.providerId;

    const providers: ProviderAnalyticsItem[] = [];
    if (flightStats) {
      const names = new Map(airlines.map((a) => [a.id, a.name]));
      const ids = new Set([...names.keys(), ...flightStats.byAirline.keys()]);
      for (const id of ids) {
        if (!wanted(id)) continue;
        const stats = flightStats.byAirline.get(id);
        providers.push(
          item(
            id,
            names.get(id) ?? stats?.airlineName ?? 'Unknown airline',
            ProviderType.AIRLINE,
            stats,
          ),
        );
      }
    }
    if (hotelStats) {
      const names = new Map(hotels.map((h) => [h.id, h.name]));
      const missing = [...hotelStats.byHotel.keys()].filter(
        (id) => !names.has(id),
      );
      for (const [id, name] of missing.length
        ? await this.hotelsService.findNamesByIds(missing)
        : new Map<string, string>()) {
        names.set(id, name);
      }
      const ids = new Set([...names.keys(), ...hotelStats.byHotel.keys()]);
      for (const id of ids) {
        if (!wanted(id)) continue;
        providers.push(
          item(
            id,
            names.get(id) ?? 'Unknown hotel',
            ProviderType.HOTEL,
            hotelStats.byHotel.get(id),
          ),
        );
      }
    }

    // One provider asked for: the summary is its row. Otherwise every matching booking counts
    // once, so a round trip on two airlines is not counted twice (its revenue is split between
    // their rows, which may then differ from the summary by a minor unit of rounding).
    const totals = query.providerId
      ? providers.reduce<BookingAnalyticsCounts>(
          (sum, p) => ({
            totalBookings: sum.totalBookings + p.totalBookings,
            paidBookings: sum.paidBookings + p.paidBookings,
            cancelledBookings: sum.cancelledBookings + p.cancelledBookings,
            pendingBookings: sum.pendingBookings + p.pendingBookings,
            revenueMinor: sum.revenueMinor + p.revenue.totalMinor,
          }),
          emptyCounts(),
        )
      : [
          flightStats?.totals,
          hotelStats?.totals,
        ].reduce<BookingAnalyticsCounts>(
          (sum, t) =>
            t
              ? {
                  totalBookings: sum.totalBookings + t.totalBookings,
                  paidBookings: sum.paidBookings + t.paidBookings,
                  cancelledBookings:
                    sum.cancelledBookings + t.cancelledBookings,
                  pendingBookings: sum.pendingBookings + t.pendingBookings,
                  revenueMinor: sum.revenueMinor + t.revenueMinor,
                }
              : sum,
          emptyCounts(),
        );

    providers.sort(
      (a, b) =>
        b.revenue.totalMinor - a.revenue.totalMinor ||
        b.totalBookings - a.totalBookings ||
        a.providerName.localeCompare(b.providerName) ||
        a.providerId.localeCompare(b.providerId),
    );
    const start = (query.page - 1) * query.limit;

    return {
      period: { from: query.from ?? null, to: query.to ?? null },
      summary: {
        totalBookings: totals.totalBookings,
        paidBookings: totals.paidBookings,
        cancelledBookings: totals.cancelledBookings,
        pendingBookings: totals.pendingBookings,
        totalRevenue: { totalMinor: totals.revenueMinor, currency },
      },
      items: providers.slice(start, start + query.limit),
      page: query.page,
      limit: query.limit,
      total: providers.length,
    };
  }
}
