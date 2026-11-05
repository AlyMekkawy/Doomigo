import {
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { Role } from '../../common/enums/shared.enums';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { AuthService } from '../auth/auth.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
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
@Controller('admin/users')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminAccountsController {
  constructor(
    private readonly authService: AuthService,
    private readonly auditService: AuditService,
  ) {}

  @Post(':id/reset-password')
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
