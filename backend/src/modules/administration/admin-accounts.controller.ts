import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { Role } from '../../common/enums/shared.enums';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { AuthService } from '../auth/auth.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ListAccountsQueryDto } from '../users/dto/list-accounts-query.dto';
import type { AccountListItem } from '../users/users.service';
import { UsersService } from '../users/users.service';
import { AuditAction, AuditActorRole } from './administration.enums';
import { AuditService } from './audit.service';

export interface TemporaryPasswordResponse {
  userId: string;
  temporaryPassword: string;
  mustChangePassword: true;
}

// Admin-only account operations. Business rules live in the owning modules
// (auth / users); this controller only orchestrates and records the audit trail.
@ApiTags('admin')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminAccountsController {
  constructor(
    private readonly authService: AuthService,
    private readonly auditService: AuditService,
    private readonly usersService: UsersService,
  ) {}

  @Get('accounts')
  @ApiOperation({
    summary:
      'List all accounts with search by name or email and filters by role and status (ACC-14)',
  })
  @ApiOkResponse({
    description:
      'Returns { items: [{ id, name, email, role, status, registeredAt }], page, limit, total }, newest registration first. No results (nothing yet, filters or search that match nothing, or a page past the end): 200 with items [] and the real total (GEN-04).',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid page, limit (1-100), role, status or search (max 100 chars).',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  listAccounts(
    @Query() query: ListAccountsQueryDto,
  ): Promise<Paginated<AccountListItem>> {
    return this.usersService.listAccounts(query);
  }

  @Post('users/:id/reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reset a traveler or moderator password to a temporary one (ACC-07a)',
  })
  @ApiOkResponse({
    description:
      'Returns { userId, temporaryPassword, mustChangePassword: true } once (Cache-Control: no-store). The user is logged out everywhere and must set a new password at the next login.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: caller is not an admin, or the target is an admin.',
  })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: unknown or deactivated user.' })
  async resetPassword(
    @Param('id') id: string,
    @CurrentUser() admin: AuthenticatedUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TemporaryPasswordResponse> {
    const reset = await this.authService.adminResetPassword(id);

    // The temporary password is deliberately not part of the audit entry.
    await this.auditService.record({
      actorUserId: admin.id,
      actorRole: AuditActorRole.ADMIN,
      action: AuditAction.ADMIN_PASSWORD_RESET,
      targetType: 'USER',
      targetId: reset.userId,
      metadata: { targetRole: reset.targetRole },
      ip: req.ip ?? null,
    });

    res.setHeader('Cache-Control', 'no-store');
    return {
      userId: reset.userId.toString(),
      temporaryPassword: reset.temporaryPassword,
      mustChangePassword: true,
    };
  }
}
