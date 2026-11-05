import {
  ForbiddenException,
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
