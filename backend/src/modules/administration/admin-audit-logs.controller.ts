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
import type { AdminAuditLogItem } from './administration.service';
import { AdministrationService } from './administration.service';
import { ListAuditLogsQueryDto } from './dto/list-audit-logs-query.dto';

// GEN-07: admin-only, read-only view of the append-only audit log. There are
// deliberately no routes that edit or delete entries.
@ApiTags('admin')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminAuditLogsController {
  constructor(private readonly administrationService: AdministrationService) {}

  @Get('audit-logs')
  @ApiOperation({
    summary:
      'Read-only audit log of admin and moderation actions, filterable by action, actor, target and date (GEN-07)',
  })
  @ApiOkResponse({
    description:
      'Returns { items: [{ id, actor: { id, role, name, email }, action, targetType, targetId, metadata, ip, createdAt }], page, limit, total }, newest entry first.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid page, limit (1-100), action, actorUserId, targetId, targetType (max 50 chars), from/to (YYYY-MM-DD), or to before from.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  listAuditLogs(
    @Query() query: ListAuditLogsQueryDto,
  ): Promise<Paginated<AdminAuditLogItem>> {
    return this.administrationService.listAuditLogs(query);
  }
}
