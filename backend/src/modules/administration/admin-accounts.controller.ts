import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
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
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { ClientSession, Connection } from 'mongoose';

import { withTransaction } from '../../common/database/with-transaction';
import type { Paginated } from '../../common/dto/pagination-query.dto';
import { Role } from '../../common/enums/shared.enums';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import type { AccountStatusChange } from '../auth/auth.service';
import { AuthService } from '../auth/auth.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../notifications/notifications.enums';
import { ListAccountsQueryDto } from '../users/dto/list-accounts-query.dto';
import { AccountStatus } from '../users/users.enums';
import type { AccountListItem } from '../users/users.service';
import { UsersService } from '../users/users.service';
import { AuditAction, AuditActorRole } from './administration.enums';
import { AuditService } from './audit.service';
import { AccountStatusChangeDto } from './dto/account-status-change.dto';

export interface TemporaryPasswordResponse {
  userId: string;
  temporaryPassword: string;
  mustChangePassword: true;
}

export interface AccountStatusResponse {
  id: string;
  status: AccountStatus;
}

// Admin-only account operations. Business rules live in the owning modules
// (auth / users); this controller only orchestrates, records the audit trail and
// sends the user notifications.
@ApiTags('admin')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminAccountsController {
  private readonly logger = new Logger(AdminAccountsController.name);

  constructor(
    private readonly authService: AuthService,
    private readonly auditService: AuditService,
    private readonly usersService: UsersService,
    private readonly notificationsService: NotificationsService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  @Get('accounts')
  @ApiOperation({
    summary:
      'List all accounts with search by name or email and filters by role and status (ACC-14)',
  })
  @ApiOkResponse({
    description:
      'Returns { items: [{ id, name, email, role, status, registeredAt }], page, limit, total }, newest registration first.',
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
    // GEN-07: the reset and its audit entry commit together, or neither does.
    const reset = await withTransaction(this.connection, async (session) => {
      const result = await this.authService.adminResetPassword(id, session);
      // The temporary password is deliberately not part of the audit entry.
      await this.auditService.record(
        {
          actorUserId: admin.id,
          actorRole: AuditActorRole.ADMIN,
          action: AuditAction.ADMIN_PASSWORD_RESET,
          targetType: 'USER',
          targetId: result.userId,
          metadata: { targetRole: result.targetRole },
          ip: req.ip ?? null,
        },
        session,
      );
      return result;
    });

    res.setHeader('Cache-Control', 'no-store');
    return {
      userId: reset.userId.toString(),
      temporaryPassword: reset.temporaryPassword,
      mustChangePassword: true,
    };
  }

  @Patch('accounts/:id/suspend')
  @ApiOperation({
    summary:
      'Suspend a traveler or moderator account; they are logged out everywhere and cannot log in (ACC-16, ACC-15)',
  })
  @ApiOkResponse({
    description:
      'Returns { id, status: "SUSPENDED" }. Existing bookings stay valid and content stays visible.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: reason is not a string or longer than 500 characters.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not an admin, or the target is an admin.',
  })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: unknown or deactivated user.',
  })
  @ApiConflictResponse({
    description: 'INVALID_STATE_TRANSITION: the account is already suspended.',
  })
  async suspend(
    @Param('id') id: string,
    @Body() body: AccountStatusChangeDto,
    @CurrentUser() admin: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<AccountStatusResponse> {
    // Throws on 404 / 403 / 409, so nothing is recorded unless the status changed.
    return this.changeStatus(
      (session) => this.authService.adminSuspend(id, session),
      AccountStatus.SUSPENDED,
      body,
      admin,
      req,
    );
  }

  @Patch('accounts/:id/reactivate')
  @ApiOperation({
    summary:
      'Reactivate a suspended traveler or moderator account (ACC-16, ACC-15)',
  })
  @ApiOkResponse({
    description:
      'Returns { id, status: "ACTIVE" }. The user can log in again; sessions from before the suspension stay invalid.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: reason is not a string or longer than 500 characters.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not an admin, or the target is an admin.',
  })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: unknown or deactivated user.',
  })
  @ApiConflictResponse({
    description: 'INVALID_STATE_TRANSITION: the account is not suspended.',
  })
  async reactivate(
    @Param('id') id: string,
    @Body() body: AccountStatusChangeDto,
    @CurrentUser() admin: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<AccountStatusResponse> {
    return this.changeStatus(
      (session) => this.authService.adminReactivate(id, session),
      AccountStatus.ACTIVE,
      body,
      admin,
      req,
    );
  }

  // GEN-07: the status change and its audit entry commit in one transaction, so a change is
  // never left without its entry. GEN-01: the notification is sent once that has committed;
  // a failure there is logged and does not undo the change.
  // The reason goes to the audit log only, never to the user.
  private async changeStatus(
    apply: (session: ClientSession) => Promise<AccountStatusChange>,
    after: AccountStatus.SUSPENDED | AccountStatus.ACTIVE,
    body: AccountStatusChangeDto,
    admin: AuthenticatedUser,
    req: Request,
  ): Promise<AccountStatusResponse> {
    const suspended = after === AccountStatus.SUSPENDED;

    const change = await withTransaction(this.connection, async (session) => {
      const changed = await apply(session);
      await this.auditService.record(
        {
          actorUserId: admin.id,
          actorRole: AuditActorRole.ADMIN,
          action: suspended
            ? AuditAction.ACCOUNT_SUSPENDED
            : AuditAction.ACCOUNT_REACTIVATED,
          targetType: 'USER',
          targetId: changed.userId,
          metadata: {
            targetRole: changed.targetRole,
            before: suspended ? AccountStatus.ACTIVE : AccountStatus.SUSPENDED,
            after,
            ...(body.reason && { reason: body.reason }),
          },
          ip: req.ip ?? null,
        },
        session,
      );
      return changed;
    });

    try {
      await this.notificationsService.notify(
        change.userId,
        suspended
          ? {
              type: NotificationType.ACCOUNT_SUSPENDED,
              title: 'Account suspended',
              message:
                'Your account has been suspended by an administrator. Your existing bookings remain valid.',
            }
          : {
              type: NotificationType.ACCOUNT_REACTIVATED,
              title: 'Account reactivated',
              message:
                'Your account has been reactivated. You can log in again.',
            },
      );
    } catch (error) {
      this.logger.error(
        `Account ${change.userId.toString()} is ${after}, but its notification failed`,
        error instanceof Error ? error.stack : String(error),
      );
    }

    return { id: change.userId.toString(), status: after };
  }
}
