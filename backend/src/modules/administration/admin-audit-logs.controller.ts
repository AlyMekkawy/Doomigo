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
import { UsersService } from '../users/users.service';
import { AuditAction, AuditActorRole } from './administration.enums';
import { AuditService } from './audit.service';
import { ListAuditLogsQueryDto } from './dto/list-audit-logs-query.dto';

// GEN-07: one row of the admin audit log. `actor.role` is the role saved when the entry was
// written. SYSTEM entries have no actor id, name or email; name and email are also null
// when the user no longer exists.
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
  ) {}

  @Get('audit-logs')
  @ApiOperation({
    summary:
      'Read-only audit log of admin actions (suspensions, deletions, ...), filterable by action, actor, target and date (GEN-07)',
  })
  @ApiOkResponse({
    description:
      'Returns { items: [{ id, actor: { id, role, name, email }, action, targetType, targetId, metadata, ip, createdAt }], page, limit, total }, newest entry first. SYSTEM entries have actor id, name and email null.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid page, limit (1-100), action, actorUserId, targetId, targetType (max 50 characters), from/to (YYYY-MM-DD), or to before from.',
  })
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  async list(
    @Query() query: ListAuditLogsQueryDto,
  ): Promise<Paginated<AdminAuditLogItem>> {
    const page = await this.auditService.list(query);
    const actorIds = page.items.flatMap((entry) =>
      entry.actorUserId ? [entry.actorUserId] : [],
    );
    const users =
      actorIds.length > 0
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
