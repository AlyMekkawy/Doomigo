import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';

import {
  ACCESS_COOKIE_NAME,
  PASSWORD_CHANGE_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
} from '../../config/business.constants';
import { UsersService } from '../users/users.service';
import {
  clearPasswordChangeCookie,
  clearSessionCookies,
  setPasswordChangeCookie,
  setSessionCookies,
} from './auth.cookies';
import { passwordChangeRequired, unauthenticated } from './auth.errors';
import { AuthService, LoggedInUser, RegisteredUser } from './auth.service';
import { CurrentUser } from './decorators/current-user.decorator';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import type { AuthenticatedUser } from './guards/jwt-auth.guard';

const cookie = (req: Request, name: string): string | undefined =>
  (req.cookies as Record<string, string> | undefined)?.[name] || undefined;

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly usersService: UsersService,
  ) {}

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Register a traveler account (ACC-01)' })
  @ApiCreatedResponse({
    description: 'Account created. Returns { id, name, email, role, termsAcceptedAt, createdAt }.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: details maps each invalid field (name, email, password, acceptedTerms) to its messages.',
  })
  @ApiConflictResponse({
    description: 'EMAIL_TAKEN: the email is already registered.',
  })
  register(@Body() dto: RegisterDto): Promise<RegisteredUser> {
    return this.authService.register(dto);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Log in as a traveler, admin or moderator (ACC-05, ACC-06)',
  })
  @ApiOkResponse({
    description: `Returns { id, name, email, role } and starts a session: sets the httpOnly "${ACCESS_COOKIE_NAME}" (15 min) and "${REFRESH_COOKIE_NAME}" (30 min idle) cookies. Tokens are never in the body.`,
  })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED: email or password missing.' })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED: "Invalid email or password" for every credential failure.',
  })
  @ApiForbiddenResponse({
    description:
      'ACCOUNT_SUSPENDED: correct credentials on a suspended account. PASSWORD_CHANGE_REQUIRED (ACC-07a): correct temporary password; no session is started, a 10-minute password_change_token cookie is set for POST /api/auth/reset-password.',
  })
  @ApiResponse({
    status: HttpStatus.LOCKED,
    description:
      'ACCOUNT_LOCKED: 5 consecutive failures lock the account for 15 minutes; details.lockedUntil says when it ends.',
  })
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoggedInUser> {
    const result = await this.authService.login(dto);
    if (result.kind === 'PASSWORD_CHANGE_REQUIRED') {
      setPasswordChangeCookie(res, result.changeToken);
      throw passwordChangeRequired();
    }
    setSessionCookies(res, result.tokens);
    return result.user;
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth(PASSWORD_CHANGE_COOKIE_NAME)
  @ApiOperation({
    summary: 'Replace an admin-issued temporary password and start a session (ACC-07a)',
  })
  @ApiOkResponse({
    description:
      'Returns { id, name, email, role }, sets the session cookies and clears the password_change_token cookie (single use).',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: details.newPassword when it breaks the password rules or equals the temporary password.',
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: change token missing, invalid, expired, already used or superseded by a newer reset; log in again with the temporary password.',
  })
  async resetPassword(
    @Body() dto: ResetPasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoggedInUser> {
    const { user, tokens } = await this.authService.completePasswordReset(
      cookie(req, PASSWORD_CHANGE_COOKIE_NAME),
      dto.newPassword,
    );
    clearPasswordChangeCookie(res);
    setSessionCookies(res, tokens);
    return user;
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Log out: revoke this device session and clear the auth cookies',
  })
  @ApiNoContentResponse({
    description: 'Always succeeds, even without a session (idempotent). Other devices stay logged in.',
  })
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.authService.logout(
      cookie(req, REFRESH_COOKIE_NAME),
      cookie(req, ACCESS_COOKIE_NAME),
    );
    clearSessionCookies(res);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({ summary: 'Current user; counts as activity for the 30-minute idle timeout' })
  @ApiOkResponse({ description: 'Returns { id, name, email, role }.' })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED (no or invalid token) or SESSION_EXPIRED (logged out or idle 30 minutes; log in again). An expired access token is renewed silently from the refresh cookie.',
  })
  async me(@CurrentUser() current: AuthenticatedUser): Promise<LoggedInUser> {
    const user = await this.usersService.findForAuth(current.id);
    if (!user) throw unauthenticated();
    return {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
    };
  }
}
