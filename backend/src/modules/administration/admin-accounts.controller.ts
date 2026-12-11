import {
  BadRequestException,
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
  ApiCreatedResponse,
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
import { MailService, escapeHtml } from '../../common/mail/mail.service';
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
import { FlightsService } from '../flights/flights.service';
import { HotelsService } from '../hotels/hotels.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../notifications/notifications.enums';
import { ListAccountsQueryDto } from '../users/dto/list-accounts-query.dto';
import { AccountStatus, ProviderType } from '../users/users.enums';
import type { AccountListItem } from '../users/users.service';
import { UsersService } from '../users/users.service';
import { AuditAction, AuditActorRole } from './administration.enums';
import { AuditService } from './audit.service';
import { AccountStatusChangeDto } from './dto/account-status-change.dto';
import { CreateModeratorDto } from './dto/create-moderator.dto';

export interface TemporaryPasswordResponse {
  userId: string;
  temporaryPassword: string;
  mustChangePassword: true;
}

export interface AccountStatusResponse {
  id: string;
  status: AccountStatus;
}

// ACC-13: the new moderator account. Never includes the temporary password or its hash.
export interface CreatedModeratorResponse {
  id: string;
  name: string;
  email: string;
  role: Role;
  status: AccountStatus;
  provider: { type: ProviderType; id: string };
  mustChangePassword: true;
  createdAt: Date;
}

// ACC-13 / GEN-01-b: the frontend login page the moderator invitation links to, after
// <APP_URL>. A placeholder until the frontend (Milestone 2) defines its login route; this
// is the only place to change it.
export const MODERATOR_LOGIN_PATH = '/login';

// ACC-13: an unknown, inactive or wrong-type provider is a bad value in the body.
const providerNotFound = (providerType: ProviderType) =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    details: {
      providerId: [
        `${providerType === ProviderType.AIRLINE ? 'Airline' : 'Hotel'} does not exist`,
      ],
    },
  });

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
    private readonly flightsService: FlightsService,
    private readonly hotelsService: HotelsService,
    private readonly mailService: MailService,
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
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  listAccounts(
    @Query() query: ListAccountsQueryDto,
  ): Promise<Paginated<AccountListItem>> {
    return this.usersService.listAccounts(query);
  }

  @Post('moderators')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Create an airline or hotel moderator account linked to one provider (ACC-13)',
    description:
      'The admin sets a temporary password; the moderator must replace it at the first login (as after an ACC-07a reset). A provider may have several moderators. The moderator is emailed a login link (never the temporary password); if that email fails, the account is still created.',
  })
  @ApiCreatedResponse({
    description:
      'Returns { id, name, email, role, status, provider: { type, id }, mustChangePassword: true, createdAt }. The temporary password is never returned.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid name, email or temporary password, a role other than AIRLINE_MODERATOR or HOTEL_MODERATOR, an unknown field, or a providerId that is not an active airline (AIRLINE_MODERATOR) or hotel (HOTEL_MODERATOR).',
  })
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  @ApiConflictResponse({
    description: 'EMAIL_TAKEN: the email is already registered.',
  })
  async createModerator(
    @Body() dto: CreateModeratorDto,
    @CurrentUser() admin: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<CreatedModeratorResponse> {
    const airline = dto.role === Role.AIRLINE_MODERATOR;
    const providerType = airline ? ProviderType.AIRLINE : ProviderType.HOTEL;

    // GEN-07: the account and its audit entry commit together, or neither does.
    const user = await withTransaction(this.connection, async (session) => {
      // The provider must be active when this commits. The claim is a write on the provider
      // in this transaction (through its owning module), so it conflicts with a concurrent
      // ACC-15 deactivation: either the deactivation wins and this 400s, or this commits
      // first and the deactivation then finds and notifies the new moderator.
      const claimed = airline
        ? await this.flightsService.claimActiveAirline(dto.providerId, session)
        : await this.hotelsService.claimActiveHotel(dto.providerId, session);
      if (!claimed) throw providerNotFound(providerType);

      const created = await this.authService.adminCreateModerator(
        {
          name: dto.name,
          email: dto.email,
          role: dto.role,
          providerType,
          providerId: dto.providerId,
          assignedBy: admin.id,
          temporaryPassword: dto.temporaryPassword,
        },
        session,
      );
      // Neither the temporary password nor the email is part of the audit entry.
      await this.auditService.record(
        {
          actorUserId: admin.id,
          actorRole: AuditActorRole.ADMIN,
          action: AuditAction.MODERATOR_CREATED,
          targetType: 'USER',
          targetId: created._id,
          metadata: {
            targetRole: dto.role,
            providerType,
            providerId: dto.providerId,
          },
          ip: req.ip ?? null,
        },
        session,
      );
      return created;
    });

    // GEN-01-b: the invitation goes out only once the account has committed. Best effort,
    // as SCHEMA.md says for mail: a failure is logged (user id and error only) and the
    // account stays created.
    try {
      await this.sendModeratorInvitation(user.name, user.email, providerType);
    } catch (error) {
      this.logger.error(
        `Moderator ${user._id.toString()} was created, but the invitation email could not be sent`,
        error instanceof Error ? error.stack : String(error),
      );
    }

    return {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      provider: { type: providerType, id: dto.providerId },
      mustChangePassword: true,
      createdAt: (user as unknown as { createdAt: Date }).createdAt,
    };
  }

  // ACC-13 / GEN-01-b: a login link only. The temporary password is never part of the
  // mail, which without SMTP is also written to the server log.
  private sendModeratorInvitation(
    name: string,
    email: string,
    providerType: ProviderType,
  ): Promise<void> {
    const kind = providerType === ProviderType.AIRLINE ? 'airline' : 'hotel';
    const link = `${this.mailService.appUrl}${MODERATOR_LOGIN_PATH}`;
    return this.mailService.send({
      to: email,
      subject: 'Your Doomigo moderator account',
      text: [
        `Hi ${name},`,
        '',
        `An administrator created a ${kind} moderator account for you on Doomigo.`,
        'Sign in with this email address and the temporary password your administrator gave you. You will be asked to choose a new password at your first sign-in:',
        link,
      ].join('\n'),
      html: [
        `<p>Hi ${escapeHtml(name)},</p>`,
        `<p>An administrator created a ${kind} moderator account for you on Doomigo.</p>`,
        '<p>Sign in with this email address and the temporary password your administrator gave you. You will be asked to choose a new password at your first sign-in.</p>',
        `<p><a href="${escapeHtml(link)}">Sign in to Doomigo</a></p>`,
      ].join('\n'),
    });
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
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.' })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: caller is not an admin, or the target is an admin.',
  })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: unknown or deactivated user, or a malformed id.' })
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
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.' })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not an admin, or the target is an admin.',
  })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: unknown or deactivated user, or a malformed id.',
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
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.' })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not an admin, or the target is an admin.',
  })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: unknown or deactivated user, or a malformed id.',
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
