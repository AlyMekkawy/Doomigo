import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiAcceptedResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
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
  setAccessCookie,
  setPasswordChangeCookie,
  setSessionCookies,
} from './auth.cookies';
import { passwordChangeRequired, unauthenticated } from './auth.errors';
import {
  AuthService,
  LoggedInUser,
  RegisteredUser,
  toLoggedInUser,
} from './auth.service';
import { CurrentUser } from './decorators/current-user.decorator';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResendVerificationDto } from './dto/resend-verification.dto';
import { OptionalJwtAuthGuard } from './guards/optional-jwt-auth.guard';
import { PasswordResetDto } from './dto/password-reset.dto';
import { EmailVerificationService } from './email-verification.service';
import { PasswordResetService } from './password-reset.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import type { AuthenticatedUser } from './guards/jwt-auth.guard';

// ACC-07: the one answer to every forgot-password request.
export const FORGOT_PASSWORD_MESSAGE =
  'If an account exists for that email, a password reset link has been sent.';

const cookie = (req: Request, name: string): string | undefined =>
  (req.cookies as Record<string, string> | undefined)?.[name] || undefined;

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly usersService: UsersService,
    private readonly emailVerification: EmailVerificationService,
    private readonly passwordReset: PasswordResetService,
  ) {}

  @Post('forgot-password')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Email a password reset link (ACC-07)',
    description:
      'No login is needed. The link opens the frontend page <APP_URL>/reset-password?token=..., which posts the token and the new password to POST /api/auth/password-reset. The link expires after 30 minutes, works once, and a newer request makes older links invalid. The answer is the same whether or not the email belongs to an account.',
  })
  @ApiAcceptedResponse({
    description:
      'Always { message }, for registered, unregistered, suspended and deactivated emails alike. Only an active account is emailed.',
  })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED: email missing or not an email address (details.email).',
  })
  async forgotPassword(
    @Body() dto: ForgotPasswordDto,
  ): Promise<{ message: string }> {
    await this.passwordReset.request(dto.email);
    return { message: FORGOT_PASSWORD_MESSAGE };
  }

  @Post('password-reset')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Set a new password with the token from the emailed reset link (ACC-07)',
    description:
      'Logs the account out on every device and starts no session: log in with the new password afterwards. Also lifts a login lockout (ACC-05).',
  })
  @ApiOkResponse({
    description: 'Returns { message } and clears any auth cookies.',
  })
  @ApiBadRequestResponse({
    description:
      'INVALID_PASSWORD_RESET_TOKEN: the link is unknown, expired, replaced by a newer one or already used; request a new one. VALIDATION_FAILED: token missing or malformed (details.token), or newPassword breaks the password rules (details.newPassword).',
  })
  async completePasswordResetByEmail(
    @Body() dto: PasswordResetDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ message: string }> {
    await this.passwordReset.reset(dto.token, dto.newPassword);
    clearSessionCookies(res);
    return { message: 'Your password has been reset. Please log in with your new password.' };
  }

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Register a traveler account and email a verification link (ACC-01, ACC-02)',
  })
  @ApiCreatedResponse({
    description:
      'Account created. Returns { id, name, email, role, termsAcceptedAt, createdAt, emailVerified: false }. A verification link (<APP_URL>/verify-email?token=..., valid 24 hours) is emailed; booking stays blocked until it is used (ACC-02).',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: details maps each invalid field (name, email, password, acceptedTerms) to its messages; any other field (for example role) is rejected as unknown.',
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
    description: `Returns { id, name, email, role, emailVerified, provider } (provider: { type: "HOTEL" | "AIRLINE", id } for moderators, else null) and starts a session: sets the httpOnly "${ACCESS_COOKIE_NAME}" (15 min) and "${REFRESH_COOKIE_NAME}" (30 min idle) cookies. Tokens are never in the body.`,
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
    summary:
      'Replace an admin-issued temporary password and start a session (ACC-07a), or reset a forgotten password with the emailed token (ACC-07)',
    description:
      'Without `token` (ACC-07a): uses the password_change_token cookie set by the login. With `token` (ACC-07, the Project Description route): the same operation as POST /api/auth/password-reset: every session is logged out and none is started; log in with the new password.',
  })
  @ApiOkResponse({
    description:
      'ACC-07a: returns { id, name, email, role, emailVerified, provider } (as POST /api/auth/login), sets the session cookies and clears the password_change_token cookie (single use). ACC-07 (with token): returns { message } and clears any auth cookies.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: details.newPassword when it breaks the password rules or equals the temporary password; details.token when a token is malformed. INVALID_PASSWORD_RESET_TOKEN (with token): the link is unknown, expired, replaced by a newer one or already used.',
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED (without token): change token missing, invalid, expired, already used or superseded by a newer reset; log in again with the temporary password.',
  })
  async resetPassword(
    @Body() dto: ResetPasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoggedInUser | { message: string }> {
    if (dto.token !== undefined) {
      return this.completePasswordResetByEmail(
        { token: dto.token, newPassword: dto.newPassword },
        res,
      );
    }
    const { user, tokens } = await this.authService.completePasswordReset(
      cookie(req, PASSWORD_CHANGE_COOKIE_NAME),
      dto.newPassword,
    );
    clearPasswordChangeCookie(res);
    setSessionCookies(res, tokens);
    return user;
  }

  @Patch('change-password')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({ summary: 'Change your password after re-entering the current one (ACC-08)' })
  @ApiNoContentResponse({
    description:
      'Password changed. A new access cookie is set; this session continues and every other session is logged out.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: details.currentPassword (incorrect or missing) or details.newPassword (breaks the rules, missing or equal to the current password).',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid session.',
  })
  @ApiResponse({
    status: HttpStatus.LOCKED,
    description:
      'ACCOUNT_LOCKED: the account is locked, or this was the 5th consecutive wrong password (shared with login); every session is logged out.',
  })
  async changePassword(
    @Body() dto: ChangePasswordDto,
    @CurrentUser() current: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    try {
      const { accessToken } = await this.authService.changePassword(current, dto);
      setAccessCookie(res, accessToken);
    } catch (error) {
      // A lock or a lost session ends this session too; field errors keep it.
      const status = (error as { getStatus?: () => number }).getStatus?.();
      if (status === HttpStatus.LOCKED || status === HttpStatus.UNAUTHORIZED) {
        clearSessionCookies(res);
      }
      throw error;
    }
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
  @ApiOkResponse({
    description:
      'Returns { id, name, email, role, emailVerified, provider }. emailVerified false means booking is blocked until the email is verified (ACC-02). provider is { type: "HOTEL" | "AIRLINE", id } for a moderator (ACC-13), else null.',
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED (no or invalid token) or SESSION_EXPIRED (logged out or idle 30 minutes; log in again). An expired access token is renewed silently from the refresh cookie.',
  })
  async me(@CurrentUser() current: AuthenticatedUser): Promise<LoggedInUser> {
    const user = await this.usersService.findForAuth(current.id);
    if (!user) throw unauthenticated();
    return toLoggedInUser(user);
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Verify the email address with the token from the emailed link (ACC-02)',
    description:
      'The link opens the frontend page <APP_URL>/verify-email?token=..., which posts the token here. No login is needed. Each link works once; requesting a new link makes older ones invalid.',
  })
  @ApiNoContentResponse({
    description: 'Email verified; booking is now allowed.',
  })
  @ApiBadRequestResponse({
    description:
      'INVALID_VERIFICATION_TOKEN: the link is unknown, expired, replaced by a newer one or already used; request a new one. VALIDATION_FAILED: token missing or malformed (details.token).',
  })
  verifyEmail(@Body() dto: VerifyEmailDto): Promise<void> {
    return this.emailVerification.verify(dto.token);
  }

  // Project Description §8.1: GET /api/auth/verify-email (ACC-02). The same operation as the POST
  // above: the same token rules (VerifyEmailDto, from the query string) and the same call.
  @Get('verify-email')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Verify the email address with the token from the emailed link (ACC-02)',
    description:
      'The same operation as POST /api/auth/verify-email, with the token in the query string (?token=...). No login is needed. Each link works once; requesting a new link makes older ones invalid. The emailed link still opens the frontend page (<APP_URL>/verify-email?token=...), not this route, so a mail scanner that prefetches links cannot use the token up.',
  })
  @ApiNoContentResponse({
    description: 'Email verified; booking is now allowed.',
  })
  @ApiBadRequestResponse({
    description:
      'INVALID_VERIFICATION_TOKEN: the link is unknown, expired, replaced by a newer one or already used; request a new one. VALIDATION_FAILED: token missing or malformed (details.token), or an unknown parameter.',
  })
  verifyEmailByLink(@Query() dto: VerifyEmailDto): Promise<void> {
    return this.emailVerification.verify(dto.token);
  }

  @Post('verify-email/resend')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(OptionalJwtAuthGuard)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'Email a new verification link (ACC-02)',
    description:
      'With a session, the link goes to the signed-in user. Without one (registering does not sign in; a missing, expired or revoked session counts as none), send { email }: the answer is then always 204, whether or not that email has an account waiting to be verified, and 409 and 429 are never returned.',
  })
  @ApiNoContentResponse({
    description:
      'Signed in: a new link was emailed; earlier links no longer work. Signed out: always.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: no session and no email, or email is not an email address (details.email; checked even with a session), or an unknown field.',
  })
  @ApiConflictResponse({
    description: 'EMAIL_ALREADY_VERIFIED (signed in only): nothing to do.',
  })
  @ApiTooManyRequestsResponse({
    description:
      'VERIFICATION_RECENTLY_SENT (signed in only): a link was sent less than 60 seconds ago; details.retryAfterSeconds says how long to wait.',
  })
  async resendVerification(
    @Body() dto: ResendVerificationDto,
    @CurrentUser() current?: AuthenticatedUser,
  ): Promise<void> {
    if (current) return this.emailVerification.resend(current.id);
    if (!dto.email) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: { email: ['Email is required'] },
      });
    }
    await this.emailVerification.resendByEmail(dto.email);
  }
}
