import { BadRequestException, HttpStatus, Injectable } from '@nestjs/common';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { BookingStatus } from '../../common/enums/shared.enums';
import {
  DEFAULT_BOOKING_CURRENCY,
  MAX_ADMIN_BOOKINGS_WINDOW,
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
  confirmedBookings: number;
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
  confirmedBookings: number;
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

  // BON-01: admin analytics dashboard showing bookings and revenue per provider over a period.
  async getAnalytics(
    query: AdminAnalyticsQueryDto,
  ): Promise<AdminAnalyticsResponse> {
    const filter = {
      status: query.status,
      createdFrom: query.from
        ? new Date(`${query.from}T00:00:00.000Z`)
        : undefined,
      createdBefore: query.to
        ? new Date(Date.parse(`${query.to}T00:00:00.000Z`) + DAY_MS)
        : undefined,
      providerId: query.providerId,
    };

    const wantsAirlines = !query.type || query.type === ProviderType.AIRLINE;
    const wantsHotels = !query.type || query.type === ProviderType.HOTEL;

    const [airlinesList, hotelsList, flightAnalytics, hotelAnalytics] =
      await Promise.all([
        wantsAirlines ? this.flightsService.findAllSummaries() : [],
        wantsHotels ? this.hotelsService.findAllSummaries() : [],
        wantsAirlines
          ? this.flightBookingsService.getAnalytics(filter)
          : new Map(),
        wantsHotels
          ? this.hotelBookingsService.getAnalytics(filter)
          : new Map(),
      ]);

    const providerMap = new Map<string, ProviderAnalyticsItem>();

    if (wantsAirlines) {
      for (const a of airlinesList) {
        if (!query.providerId || a.id === query.providerId) {
          providerMap.set(`AIRLINE:${a.id}`, {
            providerId: a.id,
            providerName: a.name,
            providerType: ProviderType.AIRLINE,
            totalBookings: 0,
            confirmedBookings: 0,
            cancelledBookings: 0,
            pendingBookings: 0,
            revenue: { totalMinor: 0, currency: DEFAULT_BOOKING_CURRENCY },
          });
        }
      }
      for (const [aId, row] of flightAnalytics) {
        if (!query.providerId || aId === query.providerId) {
          const key = `AIRLINE:${aId}`;
          const existing = providerMap.get(key);
          providerMap.set(key, {
            providerId: aId,
            providerName:
              existing?.providerName || row.airlineName || 'Unknown Airline',
            providerType: ProviderType.AIRLINE,
            totalBookings: row.totalBookings,
            confirmedBookings: row.confirmedBookings,
            cancelledBookings: row.cancelledBookings,
            pendingBookings: row.pendingBookings,
            revenue: {
              totalMinor: row.revenueMinor,
              currency: DEFAULT_BOOKING_CURRENCY,
            },
          });
        }
      }
    }

    if (wantsHotels) {
      for (const h of hotelsList) {
        if (!query.providerId || h.id === query.providerId) {
          providerMap.set(`HOTEL:${h.id}`, {
            providerId: h.id,
            providerName: h.name,
            providerType: ProviderType.HOTEL,
            totalBookings: 0,
            confirmedBookings: 0,
            cancelledBookings: 0,
            pendingBookings: 0,
            revenue: { totalMinor: 0, currency: DEFAULT_BOOKING_CURRENCY },
          });
        }
      }

      const missingHotelIds = [...hotelAnalytics.keys()].filter(
        (id) => !providerMap.has(`HOTEL:${id}`),
      );
      const missingNames = missingHotelIds.length
        ? await this.hotelsService.findNamesByIds(missingHotelIds)
        : new Map<string, string>();

      for (const [hId, row] of hotelAnalytics) {
        if (!query.providerId || hId === query.providerId) {
          const key = `HOTEL:${hId}`;
          const existing = providerMap.get(key);
          providerMap.set(key, {
            providerId: hId,
            providerName:
              existing?.providerName ||
              missingNames.get(hId) ||
              'Unknown Hotel',
            providerType: ProviderType.HOTEL,
            totalBookings: row.totalBookings,
            confirmedBookings: row.confirmedBookings,
            cancelledBookings: row.cancelledBookings,
            pendingBookings: row.pendingBookings,
            revenue: {
              totalMinor: row.revenueMinor,
              currency: DEFAULT_BOOKING_CURRENCY,
            },
          });
        }
      }
    }

    const allProviders = [...providerMap.values()];

    const summary: AdminAnalyticsSummary = {
      totalBookings: allProviders.reduce((sum, p) => sum + p.totalBookings, 0),
      confirmedBookings: allProviders.reduce(
        (sum, p) => sum + p.confirmedBookings,
        0,
      ),
      cancelledBookings: allProviders.reduce(
        (sum, p) => sum + p.cancelledBookings,
        0,
      ),
      pendingBookings: allProviders.reduce(
        (sum, p) => sum + p.pendingBookings,
        0,
      ),
      totalRevenue: {
        totalMinor: allProviders.reduce(
          (sum, p) => sum + p.revenue.totalMinor,
          0,
        ),
        currency: DEFAULT_BOOKING_CURRENCY,
      },
    };

    allProviders.sort(
      (a, b) =>
        b.revenue.totalMinor - a.revenue.totalMinor ||
        b.totalBookings - a.totalBookings ||
        a.providerName.localeCompare(b.providerName),
    );

    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const start = (page - 1) * limit;
    const items = allProviders.slice(start, start + limit);

    return {
      period: {
        from: query.from ?? null,
        to: query.to ?? null,
      },
      summary,
      items,
      page,
      limit,
      total: allProviders.length,
    };
  }
}
