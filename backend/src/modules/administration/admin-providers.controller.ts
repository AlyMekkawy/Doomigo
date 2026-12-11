import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpStatus,
  Logger,
  NotFoundException,
  Param,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';
import type { ClientSession, Connection } from 'mongoose';

import { withTransaction } from '../../common/database/with-transaction';
import { Role } from '../../common/enums/shared.enums';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { FlightBookingsService } from '../flight-bookings/flight-bookings.service';
import { FlightsService } from '../flights/flights.service';
import { HotelBookingsService } from '../hotel-bookings/hotel-bookings.service';
import { HotelsService } from '../hotels/hotels.service';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import { ProviderType } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { AuditAction, AuditActorRole } from './administration.enums';
import { AuditService } from './audit.service';
import type { Paginated } from '../../common/dto/pagination-query.dto';
import { AccountStatusChangeDto } from './dto/account-status-change.dto';
import { ListProvidersQueryDto } from './dto/list-providers-query.dto';

// ACC-15: one row of the admin providers list.
export interface ProviderListItem {
  id: string;
  type: 'airline' | 'hotel';
  name: string;
  isActive: boolean;
  createdAt: Date | null;
}

// The :type path values of spec 8.2.
const PATH_TYPES: Record<string, ProviderType> = {
  airline: ProviderType.AIRLINE,
  hotel: ProviderType.HOTEL,
};

export interface ProviderStatusResponse {
  id: string;
  type: 'airline' | 'hotel';
  isActive: boolean;
}

type ProviderStatusChange =
  | { outcome: 'CHANGED'; name: string }
  | { outcome: 'NOT_FOUND' }
  | { outcome: 'INVALID_STATE' };

// Like every bad path value in the API (malformed id, unknown IATA code): 404.
const providerNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Provider not found',
  });

const invalidStateTransition = (message: string) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'INVALID_STATE_TRANSITION',
    message,
  });

const NOT_FOUND =
  'NOT_FOUND: :type is not airline or hotel, or the id is unknown or malformed.';

// ACC-15: an admin deactivates or reactivates a hotel or airline. The isActive flag is
// owned by the flights and hotels modules; this controller orchestrates the change, its
// audit entry (GEN-07) and the notifications (GEN-01), as ACC-16 does for accounts.
@ApiTags('admin')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@Controller('admin/providers')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminProvidersController {
  private readonly logger = new Logger(AdminProvidersController.name);

  constructor(
    private readonly flightsService: FlightsService,
    private readonly hotelsService: HotelsService,
    private readonly flightBookingsService: FlightBookingsService,
    private readonly hotelBookingsService: HotelBookingsService,
    private readonly usersService: UsersService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'List hotels and airlines, active or not (ACC-15)',
    description:
      'Sorted by name. Filter by type (airline, hotel), status (ACTIVE, INACTIVE) and q (case-insensitive substring of the name).',
  })
  @ApiOkResponse({
    description:
      'One page (page and limit, 10 by default, GEN-05): { items: [{ id, type, name, isActive, createdAt }], page, limit, total }. type is the path value used by deactivate and reactivate.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: unknown type or status, q over 100 characters, invalid page or limit, or an unknown parameter.',
  })
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  async list(
    @Query() query: ListProvidersQueryDto,
  ): Promise<Paginated<ProviderListItem>> {
    // shortcut: merges and pages in memory; fine for the seeded provider counts, move to a
    // per-module paged query if providers reach the thousands.
    const [airlines, hotels] = await Promise.all([
      query.type === 'hotel' ? [] : this.flightsService.findAllForAdmin(),
      query.type === 'airline' ? [] : this.hotelsService.findAllForAdmin(),
    ]);
    const needle = query.q?.toLowerCase();
    const items: ProviderListItem[] = [
      ...airlines.map((p) => ({ ...p, type: 'airline' as const })),
      ...hotels.map((p) => ({ ...p, type: 'hotel' as const })),
    ]
      .filter(
        (p) =>
          (!query.status || p.isActive === (query.status === 'ACTIVE')) &&
          (!needle || p.name.toLowerCase().includes(needle)),
      )
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .map(({ id, type, name, isActive, createdAt }) => ({ id, type, name, isActive, createdAt }));

    const start = (query.page - 1) * query.limit;
    return {
      items: items.slice(start, start + query.limit),
      page: query.page,
      limit: query.limit,
      total: items.length,
    };
  }

  @Patch(':type/:id/deactivate')
  @ApiOperation({
    summary: 'Deactivate a hotel or airline (ACC-15)',
    description:
      "Its listings are hidden and cannot be booked; its public page and its moderators' edits return 404. Existing Confirmed bookings remain valid. Its moderators and travelers with upcoming Confirmed bookings are notified.",
  })
  @ApiParam({ name: 'type', enum: ['airline', 'hotel'] })
  @ApiOkResponse({ description: 'Returns { id, type, isActive: false }.' })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: reason is not a string or longer than 500 characters.',
  })
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  @ApiConflictResponse({
    description:
      'INVALID_STATE_TRANSITION: the provider is already deactivated.',
  })
  deactivate(
    @Param('type') type: string,
    @Param('id') id: string,
    @Body() body: AccountStatusChangeDto,
    @CurrentUser() admin: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<ProviderStatusResponse> {
    return this.changeStatus(type, id, false, body, admin, req);
  }

  @Patch(':type/:id/reactivate')
  @ApiOperation({
    summary: 'Reactivate a deactivated hotel or airline (ACC-15)',
    description:
      'Its listings, public page and moderator edits are available again. Its moderators are notified.',
  })
  @ApiParam({ name: 'type', enum: ['airline', 'hotel'] })
  @ApiOkResponse({ description: 'Returns { id, type, isActive: true }.' })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: reason is not a string or longer than 500 characters.',
  })
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  @ApiConflictResponse({
    description: 'INVALID_STATE_TRANSITION: the provider is already active.',
  })
  reactivate(
    @Param('type') type: string,
    @Param('id') id: string,
    @Body() body: AccountStatusChangeDto,
    @CurrentUser() admin: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<ProviderStatusResponse> {
    return this.changeStatus(type, id, true, body, admin, req);
  }

  // GEN-07: the status change and its audit entry commit in one transaction; a 404 or 409
  // throws before the audit entry, so nothing is recorded. GEN-01: notifications are sent
  // once that has committed; a failure there is logged and does not undo the change.
  // The reason goes to the audit log only, never to the notified users.
  private async changeStatus(
    pathType: string,
    id: string,
    active: boolean,
    body: AccountStatusChangeDto,
    admin: AuthenticatedUser,
    req: Request,
  ): Promise<ProviderStatusResponse> {
    const providerType = Object.hasOwn(PATH_TYPES, pathType)
      ? PATH_TYPES[pathType]
      : undefined;
    if (!providerType) throw providerNotFound();
    const airline = providerType === ProviderType.AIRLINE;

    const name = await withTransaction(this.connection, async (session) => {
      const change = await this.setActive(providerType, id, active, session);
      if (change.outcome === 'NOT_FOUND') throw providerNotFound();
      if (change.outcome === 'INVALID_STATE') {
        throw invalidStateTransition(
          active
            ? 'Provider is already active'
            : 'Provider is already deactivated',
        );
      }
      await this.auditService.record(
        {
          actorUserId: admin.id,
          actorRole: AuditActorRole.ADMIN,
          action: active
            ? AuditAction.PROVIDER_REACTIVATED
            : AuditAction.PROVIDER_DEACTIVATED,
          targetType: providerType,
          targetId: id,
          metadata: {
            name: change.name,
            before: !active,
            after: active,
            ...(body.reason && { reason: body.reason }),
          },
          ip: req.ip ?? null,
        },
        session,
      );
      return change.name;
    });

    try {
      await this.notify(providerType, id, name, active);
    } catch (error) {
      this.logger.error(
        `${providerType} ${id} is ${active ? 'active' : 'deactivated'}, but its notifications failed`,
        error instanceof Error ? error.stack : String(error),
      );
    }

    return { id, type: airline ? 'airline' : 'hotel', isActive: active };
  }

  private setActive(
    providerType: ProviderType,
    id: string,
    active: boolean,
    session: ClientSession,
  ): Promise<ProviderStatusChange> {
    return providerType === ProviderType.AIRLINE
      ? this.flightsService.setAirlineActive(id, active, session)
      : this.hotelsService.setHotelActive(id, active, session);
  }

  // Moderators always; on deactivation also travelers with upcoming Confirmed bookings,
  // told that their booking remains valid.
  private async notify(
    providerType: ProviderType,
    id: string,
    name: string,
    active: boolean,
  ): Promise<void> {
    const airline = providerType === ProviderType.AIRLINE;
    const kind = airline ? 'airline' : 'hotel';
    const payload = { providerType, providerId: id };
    const moderators = await this.usersService.findModeratorIdsByProvider(
      providerType,
      id,
    );

    if (active) {
      await this.notificationsService.notifyMany(moderators, {
        type: NotificationType.PROVIDER_REACTIVATED,
        title: `${airline ? 'Airline' : 'Hotel'} reactivated`,
        message: `${name} has been reactivated by an administrator. Its listings are visible and can be booked again.`,
        payload,
      });
      return;
    }

    const now = new Date();
    const travelers = airline
      ? await this.flightBookingsService.findUserIdsWithUpcomingFlights(id, now)
      : await this.hotelBookingsService.findUserIdsWithUpcomingStays(
          id,
          now.toISOString().slice(0, 10),
        );
    await this.notificationsService.notifyMany(moderators, {
      type: NotificationType.PROVIDER_DEACTIVATED,
      title: `${airline ? 'Airline' : 'Hotel'} deactivated`,
      message: `${name} has been deactivated by an administrator. Its listings are hidden and cannot be booked until it is reactivated.`,
      payload,
    });
    await this.notificationsService.notifyMany(travelers, {
      type: NotificationType.PROVIDER_DEACTIVATED,
      title: `${airline ? 'Airline' : 'Hotel'} deactivated`,
      message: `The ${kind} ${name} has been deactivated. Your confirmed booking remains valid.`,
      payload,
    });
  }
}
