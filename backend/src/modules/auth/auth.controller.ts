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
  REFRESH_COOKIE_NAME,
} from '../../config/business.constants';
import { UsersService } from '../users/users.service';
import { clearSessionCookies, setSessionCookies } from './auth.cookies';
import { unauthenticated } from './auth.errors';
import { AuthService, LoggedInUser, RegisteredUser } from './auth.service';
import { CurrentUser } from './decorators/current-user.decorator';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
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
    description: `Returns { id, name, email, role } and starts a session: sets the httpOnly "${ACCESS_COOKIE_NAME}" (15 min) and "${REFRESH_COOKIE_NAME}" (path /api/auth) cookies. Tokens are never in the body.`,
  })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED: email or password missing.' })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED: "Invalid email or password" for every credential failure.',
  })
  @ApiForbiddenResponse({
    description: 'ACCOUNT_SUSPENDED: correct credentials on a suspended account.',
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
    const { user, tokens } = await this.authService.login(dto);
    setSessionCookies(res, tokens);
    return user;
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Rotate the refresh token and issue a new access token',
  })
  @ApiOkResponse({
    description: 'Returns { id, name, email, role } and sets new access and refresh cookies. The old refresh token stops working.',
  })
  @ApiUnauthorizedResponse({
    description: 'SESSION_EXPIRED: refresh token missing, revoked, reused or idle for 30 minutes; cookies are cleared and a new login is required.',
  })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoggedInUser> {
    try {
      const { user, tokens } = await this.authService.refresh(
        cookie(req, REFRESH_COOKIE_NAME),
      );
      setSessionCookies(res, tokens);
      return user;
    } catch (error) {
      clearSessionCookies(res);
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
  @ApiOkResponse({ description: 'Returns { id, name, email, role }.' })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED (no or invalid token), ACCESS_TOKEN_EXPIRED (call /api/auth/refresh) or SESSION_EXPIRED (logged out or idle 30 minutes; log in again).',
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
