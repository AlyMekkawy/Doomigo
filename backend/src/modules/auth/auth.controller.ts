import { Body, Controller, HttpCode, HttpStatus, Post, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CookieOptions, Response } from 'express';

import {
  AUTH_COOKIE_NAME,
  JWT_TTL_MINUTES,
} from '../../config/business.constants';
import { AuthService, LoggedInUser, RegisteredUser } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';

// ACC-05: the session lives only in this cookie; it is never readable by browser scripts.
export const AUTH_COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  path: '/',
  maxAge: JWT_TTL_MINUTES * 60_000,
};

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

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
    description: `Returns { id, name, email, role } and sets the httpOnly, Secure, SameSite=Lax "${AUTH_COOKIE_NAME}" cookie. The token is never in the body.`,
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
    const { user, token } = await this.authService.login(dto);
    res.cookie(AUTH_COOKIE_NAME, token, AUTH_COOKIE_OPTIONS);
    return user;
  }
}
