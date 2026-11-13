import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';

// No valid credentials: missing, malformed or forged token, or an unusable account.
export const unauthenticated = () =>
  new UnauthorizedException({
    statusCode: HttpStatus.UNAUTHORIZED,
    code: 'UNAUTHENTICATED',
    message: 'Authentication required',
  });

// The session was revoked (logout) or idle for too long: a new login is required.
export const sessionExpired = () =>
  new UnauthorizedException({
    statusCode: HttpStatus.UNAUTHORIZED,
    code: 'SESSION_EXPIRED',
    message: 'Session expired, please log in again',
  });

// ACC-07a: correct temporary password; the user must set a new one before getting a session.
export const passwordChangeRequired = () =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'PASSWORD_CHANGE_REQUIRED',
    message: 'You must set a new password before continuing',
  });

// ACC-07a: the change token is missing, invalid, expired or already used.
export const passwordChangeExpired = () =>
  new UnauthorizedException({
    statusCode: HttpStatus.UNAUTHORIZED,
    code: 'UNAUTHENTICATED',
    message: 'Password change session expired, please log in again',
  });

// ACC-02: booking requires a verified email address.
export const emailNotVerified = () =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'EMAIL_NOT_VERIFIED',
    message:
      'Please verify your email address before booking. You can request a new verification link.',
  });

// ACC-02: unknown, expired, replaced or already used verification link.
export const invalidVerificationToken = () =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'INVALID_VERIFICATION_TOKEN',
    message:
      'This verification link is invalid or has expired. Please request a new one.',
  });

// ACC-07: unknown, expired, replaced or already used reset link (one message for all).
export const invalidPasswordResetToken = () =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'INVALID_PASSWORD_RESET_TOKEN',
    message:
      'This password reset link is invalid or has expired. Please request a new one.',
  });

export const emailAlreadyVerified = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'EMAIL_ALREADY_VERIFIED',
    message: 'Your email address is already verified',
  });

export const verificationRecentlySent = (retryAfterSeconds: number) =>
  new HttpException(
    {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      code: 'VERIFICATION_RECENTLY_SENT',
      message: `A verification email was just sent. You can request another in ${retryAfterSeconds} seconds.`,
      details: { retryAfterSeconds },
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
