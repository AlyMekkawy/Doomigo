import type { CookieOptions, Response } from 'express';

import {
  ACCESS_COOKIE_NAME,
  ACCESS_TOKEN_TTL_MINUTES,
  REFRESH_COOKIE_NAME,
  SESSION_IDLE_MINUTES,
} from '../../config/business.constants';

// Session tokens live only in httpOnly cookies; they are never readable by browser scripts.
const ACCESS_COOKIE_BASE: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  path: '/',
};

// The refresh token is only ever sent to the auth endpoints.
const REFRESH_COOKIE_BASE: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: '/api/auth',
};

export const ACCESS_COOKIE_OPTIONS: CookieOptions = {
  ...ACCESS_COOKIE_BASE,
  maxAge: ACCESS_TOKEN_TTL_MINUTES * 60_000,
};

export const REFRESH_COOKIE_OPTIONS: CookieOptions = {
  ...REFRESH_COOKIE_BASE,
  maxAge: SESSION_IDLE_MINUTES * 60_000,
};

export const setSessionCookies = (
  res: Response,
  tokens: { accessToken: string; refreshToken: string },
): void => {
  res.cookie(ACCESS_COOKIE_NAME, tokens.accessToken, ACCESS_COOKIE_OPTIONS);
  res.cookie(REFRESH_COOKIE_NAME, tokens.refreshToken, REFRESH_COOKIE_OPTIONS);
};

// Must use the same name, path and flags as when set, or browsers keep the cookie.
export const clearSessionCookies = (res: Response): void => {
  res.clearCookie(ACCESS_COOKIE_NAME, ACCESS_COOKIE_BASE);
  res.clearCookie(REFRESH_COOKIE_NAME, REFRESH_COOKIE_BASE);
};
