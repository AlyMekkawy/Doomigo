import { Injectable } from '@nestjs/common';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { BookingStatus } from '../../common/enums/shared.enums';
import {
  AdminFlightBookingRow,
  FlightBookingsService,
} from '../flight-bookings/flight-bookings.service';
import {
  AdminHotelBookingRow,
  HotelBookingsService,
} from '../hotel-bookings/hotel-bookings.service';
import { HotelsService } from '../hotels/hotels.service';
import { UsersService } from '../users/users.service';
import {
  AdminBookingType,
  AuditAction,
  AuditActorRole,
} from './administration.enums';
import { AuditService, ListAuditLogsInput } from './audit.service';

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
}

// GEN-07: one row of the admin audit log. `actor.role` is the role saved when the entry
// was written; id, name and email are null for SYSTEM actions (and name / email when
// the user no longer exists).
export interface AdminAuditLogItem {
  id: string;
  actor: {
    id: string | null;
    role: AuditActorRole;
    name: string | null;
    email: string | null;
  };
  action: AuditAction;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
  ip: string | null;
  createdAt: Date;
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
    private readonly usersService: UsersService,
    private readonly auditService: AuditService,
  ) {}

  // ACC-17: read-only list of every flight and hotel booking, newest first.
  // Each owning module returns its newest page*limit rows; they are merged here and
  // the requested page is sliced out. Deep pages therefore read more rows, which is
  // acceptable for an admin view and keeps each collection behind its own module.
  async listBookings(
    input: ListAdminBookingsInput,
  ): Promise<Paginated<AdminBookingListItem>> {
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

  // GEN-07: read-only audit log page, with actor names looked up through UsersService
  // (kept here so AuditService, which every module may import, does not depend on users).
  async listAuditLogs(
    input: ListAuditLogsInput,
  ): Promise<Paginated<AdminAuditLogItem>> {
    const page = await this.auditService.list(input);
    const actorIds = page.items.flatMap((item) =>
      item.actorUserId ? [item.actorUserId] : [],
    );
    const users = actorIds.length
      ? await this.usersService.findSummariesByIds(actorIds)
      : new Map<string, { name: string; email: string }>();

    return {
      ...page,
      items: page.items.map(({ actorUserId, actorRole, ...entry }) => {
        const user = actorUserId ? users.get(actorUserId) : undefined;
        return {
          id: entry.id,
          actor: {
            id: actorUserId,
            role: actorRole,
            name: user?.name ?? null,
            email: user?.email ?? null,
          },
          action: entry.action,
          targetType: entry.targetType,
          targetId: entry.targetId,
          metadata: entry.metadata,
          ip: entry.ip,
          createdAt: entry.createdAt,
        };
      }),
    };
  }
}
