import request from 'supertest';

// Secure cookies are not replayed by supertest over plain http, so tests
// capture Set-Cookie headers and send an explicit Cookie header instead.

export const setCookies = (res: request.Response): string[] => {
  const header = res.headers['set-cookie'] as string | string[] | undefined;
  if (!header) return [];
  return Array.isArray(header) ? header : [header];
};

export const findSetCookie = (
  res: request.Response,
  name: string,
): string | undefined =>
  setCookies(res).find((cookie) => cookie.startsWith(`${name}=`));

export const cookieValue = (setCookie: string | undefined): string | undefined =>
  setCookie?.split(';')[0].split('=').slice(1).join('=');

// Builds a Cookie header value from the named cookies set on a response.
export const cookieHeader = (
  res: request.Response,
  names: string[] = ['access_token', 'refresh_token'],
): string =>
  names
    .map((name) => {
      const value = cookieValue(findSetCookie(res, name));
      return value ? `${name}=${value}` : null;
    })
    .filter(Boolean)
    .join('; ');

// A cookie is cleared when it is re-sent empty with an expiry in the past.
export const isClearedCookie = (setCookie: string | undefined): boolean => {
  if (!setCookie) return false;
  if (cookieValue(setCookie) !== '') return false;
  const maxAge = /Max-Age=(-?\d+)/i.exec(setCookie);
  if (maxAge) return Number(maxAge[1]) <= 0;
  const expires = /Expires=([^;]+)/i.exec(setCookie);
  return !!expires && Date.parse(expires[1]) <= Date.now();
};
