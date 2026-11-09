import type { CookieOptions, Response } from 'express';

import {
  ACCESS_COOKIE_NAME,
  ACCESS_TOKEN_TTL_MINUTES,
  PASSWORD_CHANGE_COOKIE_NAME,
  PASSWORD_CHANGE_TOKEN_TTL_MINUTES,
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

// Sent with every request so the auth guard can silently renew an expired access token.
// SameSite=Strict keeps it off cross-site requests.
const REFRESH_COOKIE_BASE: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: '/',
};

// ACC-07a: only ever sent to the endpoint that consumes it.
const PASSWORD_CHANGE_COOKIE_BASE: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: '/api/auth/reset-password',
};

export const ACCESS_COOKIE_OPTIONS: CookieOptions = {
  ...ACCESS_COOKIE_BASE,
  maxAge: ACCESS_TOKEN_TTL_MINUTES * 60_000,
};

export const REFRESH_COOKIE_OPTIONS: CookieOptions = {
  ...REFRESH_COOKIE_BASE,
  maxAge: SESSION_IDLE_MINUTES * 60_000,
};

export const PASSWORD_CHANGE_COOKIE_OPTIONS: CookieOptions = {
  ...PASSWORD_CHANGE_COOKIE_BASE,
  maxAge: PASSWORD_CHANGE_TOKEN_TTL_MINUTES * 60_000,
};

export const setSessionCookies = (
  res: Response,
  tokens: { accessToken: string; refreshToken: string },
): void => {
  res.cookie(ACCESS_COOKIE_NAME, tokens.accessToken, ACCESS_COOKIE_OPTIONS);
  res.cookie(REFRESH_COOKIE_NAME, tokens.refreshToken, REFRESH_COOKIE_OPTIONS);
};

// ACC-06: re-sent on every authenticated request with a fresh Max-Age, so the browser keeps the
// refresh cookie exactly as long as the server keeps the session (30 minutes after the last
// request), instead of dropping it 30 minutes after login.
export const setRefreshCookie = (res: Response, refreshToken: string): void => {
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, REFRESH_COOKIE_OPTIONS);
};

// Replaces only the access token, e.g. after a password change on the current session.
export const setAccessCookie = (res: Response, accessToken: string): void => {
  res.cookie(ACCESS_COOKIE_NAME, accessToken, ACCESS_COOKIE_OPTIONS);
};

// Must use the same name, path and flags as when set, or browsers keep the cookie.
export const clearSessionCookies = (res: Response): void => {
  res.clearCookie(ACCESS_COOKIE_NAME, ACCESS_COOKIE_BASE);
  res.clearCookie(REFRESH_COOKIE_NAME, REFRESH_COOKIE_BASE);
};

export const setPasswordChangeCookie = (res: Response, token: string): void => {
  res.cookie(
    PASSWORD_CHANGE_COOKIE_NAME,
    token,
    PASSWORD_CHANGE_COOKIE_OPTIONS,
  );
};

export const clearPasswordChangeCookie = (res: Response): void => {
  res.clearCookie(PASSWORD_CHANGE_COOKIE_NAME, PASSWORD_CHANGE_COOKIE_BASE);
};
