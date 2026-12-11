import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { Role } from '../../common/enums/shared.enums';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { FlightsService } from '../flights/flights.service';
import { HotelsService } from '../hotels/hotels.service';
import { ContentReportsService } from './content-reports.service';
import { UsersService } from '../users/users.service';
import { AuditAction, AuditActorRole } from './administration.enums';
import { AuditService } from './audit.service';
import { ListAuditLogsQueryDto } from './dto/list-audit-logs-query.dto';

// GEN-07: one row of the admin audit log. `actor.role` is the role saved when the entry was
// written. SYSTEM entries have no actor id, name or email; name and email are also null
// when the user no longer exists.
export interface AdminAuditLogItem {
  targetName: string | null;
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

// GEN-07: admin-only, read-only view of the append-only audit log. There are deliberately
// no routes that edit or delete entries, and the AuditLog model rejects both.
@ApiTags('admin')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminAuditLogsController {
  constructor(
    private readonly auditService: AuditService,
    private readonly usersService: UsersService,
    private readonly flightsService: FlightsService,
    private readonly hotelsService: HotelsService,
    private readonly reportsService: ContentReportsService,
  ) {}

  // A readable name for each entry's target: the account or provider's current name, else what the
  // entry itself recorded (a name or the content's excerpt), else the reported item's excerpt.
  private async targetNames(
    entries: { targetType: string; targetId: string | null }[],
    users: Map<string, { name: string }>,
  ): Promise<Map<string, string>> {
    const idsOf = (type: string) =>
      entries.flatMap((e) =>
        e.targetType.toUpperCase() === type && e.targetId ? [e.targetId] : [],
      );
    const airlines = idsOf('AIRLINE');
    const hotels = idsOf('HOTEL');
    const reports = idsOf('CONTENT_REPORT');
    const [airlineNames, hotelNames, excerpts] = await Promise.all([
      airlines.length
        ? this.flightsService.findNamesByIds(airlines)
        : new Map<string, string>(),
      hotels.length
        ? this.hotelsService.findNamesByIds(hotels)
        : new Map<string, string>(),
      reports.length
        ? this.reportsService.findExcerptsByIds(reports)
        : new Map<string, string>(),
    ]);
    return new Map([
      ...[...users].map(([id, user]): [string, string] => [id, user.name]),
      ...airlineNames,
      ...hotelNames,
      ...excerpts,
    ]);
  }

  @Get('audit-logs')
  @ApiOperation({
    summary:
      'Read-only audit log of admin actions (suspensions, deletions, ...), filterable by action, actor, target and date (GEN-07)',
  })
  @ApiOkResponse({
    description:
      'Returns { items: [{ id, actor: { id, role, name, email }, action, targetType, targetId, targetName, metadata, ip, createdAt }], page, limit, total }, newest entry first. targetName is the account, hotel or airline name, or an excerpt of the content; null when nothing is known. SYSTEM entries have actor id, name and email null.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid page, limit (1-100), action, actorUserId, targetId, targetType (max 50 characters), from/to (YYYY-MM-DD), or to before from.',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  async list(
    @Query() query: ListAuditLogsQueryDto,
  ): Promise<Paginated<AdminAuditLogItem>> {
    const page = await this.auditService.list(query);
    const actorIds = page.items.flatMap((entry) =>
      entry.actorUserId ? [entry.actorUserId] : [],
    );
    // One user lookup per page, for actors and account targets together.
    const userIds = [
      ...actorIds,
      ...page.items.flatMap((e) =>
        e.targetType === 'USER' && e.targetId ? [e.targetId] : [],
      ),
    ];
    const users =
      userIds.length > 0
        ? await this.usersService.findSummariesByIds(userIds)
        : new Map<string, { name: string; email: string }>();

    const names = await this.targetNames(page.items, users);
    const recorded = (metadata: unknown) => {
      const m = metadata as
        { name?: unknown; excerpt?: unknown } | null | undefined;
      const text = m?.name ?? m?.excerpt;
      return typeof text === 'string' && text ? text : null;
    };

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
          targetName:
            (entry.targetId ? names.get(entry.targetId) : null) ??
            recorded(entry.metadata),
          metadata: entry.metadata,
          ip: entry.ip,
          createdAt: entry.createdAt,
        };
      }),
    };
  }
}
