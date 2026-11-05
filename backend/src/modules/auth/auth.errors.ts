import { HttpStatus, UnauthorizedException } from '@nestjs/common';

// No valid credentials: missing, malformed or forged token, or an unusable account.
export const unauthenticated = () =>
  new UnauthorizedException({
    statusCode: HttpStatus.UNAUTHORIZED,
    code: 'UNAUTHENTICATED',
    message: 'Authentication required',
  });

// The access JWT expired but the session may still be live: call POST /api/auth/refresh.
export const accessTokenExpired = () =>
  new UnauthorizedException({
    statusCode: HttpStatus.UNAUTHORIZED,
    code: 'ACCESS_TOKEN_EXPIRED',
    message: 'Access token expired',
  });

// The session was revoked (logout) or idle for too long: a new login is required.
export const sessionExpired = () =>
  new UnauthorizedException({
    statusCode: HttpStatus.UNAUTHORIZED,
    code: 'SESSION_EXPIRED',
    message: 'Session expired, please log in again',
  });
