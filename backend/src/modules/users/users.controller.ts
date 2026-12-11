import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';

import { Role } from '../../common/enums/shared.enums';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { clearSessionCookies } from '../auth/auth.cookies';
import { unauthenticated } from '../auth/auth.errors';
import { AuthService } from '../auth/auth.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { DeactivateAccountDto } from './dto/deactivate-account.dto';
import { UpdateUserProfileDto } from './dto/update-user-profile.dto';
import type { UserProfileView } from './users.service';
import { UsersService } from './users.service';

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly referenceDataService: ReferenceDataService,
    // ACC-12: deactivation checks the password and ends the sessions, which auth owns.
    private readonly authService: AuthService,
  ) {}

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'Your own profile (ACC-11, ACC-09)',
    description:
      "Always the signed-in account: no route outside /api/admin takes another user's id (ACC-11). Any role. The same profile PATCH /api/users/me returns; GET /api/auth/me stays the short session check (ACC-19).",
  })
  @ApiOkResponse({
    description:
      'Returns { id, name, email, role, phone, displayCurrency }. Unset optional values are null.',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  async getMe(
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<UserProfileView> {
    const profile = await this.usersService.findProfile(current.id);
    if (!profile) throw unauthenticated();
    return profile;
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({ summary: 'Update your profile (ACC-09)' })
  @ApiOkResponse({
    description:
      'Returns { id, name, email, role, phone, displayCurrency }. Unset optional values are null.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: no profile field sent (details.body), a supplied field is null, blank or invalid (details.name, details.phone, details.displayCurrency; displayCurrency must be one of GET /api/currencies), or an unknown field such as email or role.',
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  async updateMe(
    @Body() dto: UpdateUserProfileDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<UserProfileView> {
    if (
      dto.name === undefined &&
      dto.phone === undefined &&
      dto.displayCurrency === undefined
    ) {
      const message = 'Provide at least one profile field to update';
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: { body: [message] },
      });
    }

    // ACC-09: only a supported currency (GEN-12, GET /api/currencies); nothing is saved otherwise.
    if (
      dto.displayCurrency !== undefined &&
      !(await this.referenceDataService.isSupportedCurrency(dto.displayCurrency))
    ) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: {
          displayCurrency: [
            'Display currency must be one of the supported currencies',
          ],
        },
      });
    }

    const updated = await this.usersService.updateProfile(current.id, dto);
    if (!updated) throw unauthenticated();
    return updated;
  }

  @Delete('me')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER, Role.AIRLINE_MODERATOR, Role.HOTEL_MODERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'Deactivate your own account (ACC-12)',
    description:
      'Confirm with your current password ({ password }). Blocked while you have upcoming Confirmed bookings: a flight booking with a flight still to depart, or a hotel reservation whose check-out is today or later in the hotel\'s time zone. A payment still in progress is cancelled: your Pending Payment bookings become Expired, their seats and rooms are released and their payments cancelled (a payment that already went through is refunded in full). The account becomes DEACTIVATED: every session ends, the auth cookies are cleared, and it can no longer log in (the same "invalid email or password" as an unknown account). Your posts and public itineraries are hidden; your comments and reviews stay, shown as "Deleted user". Your bookings, payments and refunds are kept. Travelers and moderators only; admin accounts cannot be deactivated.',
  })
  @ApiNoContentResponse({
    description: 'Deactivated; the auth cookies are cleared.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: password missing, or not the current password (details.password), or an unknown field. A wrong password counts toward the login lockout (ACC-05).',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: an admin account.',
  })
  @ApiResponse({
    status: HttpStatus.LOCKED,
    description:
      'ACCOUNT_LOCKED: too many wrong passwords (shared with login, ACC-05); every session ends.',
  })
  @ApiConflictResponse({
    description:
      'ACCOUNT_HAS_UPCOMING_BOOKINGS: details { flightBookings, hotelReservations } count your upcoming Confirmed bookings; nothing changed.',
  })
  async deactivateMe(
    @Body() dto: DeactivateAccountDto,
    @CurrentUser() current: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.authService.deactivateOwnAccount(current, dto.password);
    clearSessionCookies(res);
  }
}
