import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { JwtService, TokenExpiredError } from '@nestjs/jwt';
import type { Request, Response } from 'express';

import { Role } from '../../../common/enums/shared.enums';
import {
  ACCESS_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
} from '../../../config/business.constants';
import { AccountStatus } from '../../users/users.enums';
import { UsersService } from '../../users/users.service';
import { AuthSessionsService } from '../auth-sessions.service';
import {
  clearSessionCookies,
  setRefreshCookie,
  setSessionCookies,
} from '../auth.cookies';
import { sessionExpired, unauthenticated } from '../auth.errors';
import { JwtClaims, signAccessToken } from '../auth.tokens';

export interface AuthenticatedUser {
  id: string;
  role: Role;
  sessionId: string;
  // ACC-02: always set by this guard from the account; missing counts as unverified.
  emailVerified?: boolean;
}

export type AuthenticatedRequest = Request & { user: AuthenticatedUser };

type AccessCheck =
  | { status: 'VALID'; claims: JwtClaims }
  | { status: 'MISSING' | 'EXPIRED' | 'INVALID' };

// Protects a route and enforces the session contract on every request:
// - a valid access JWT, an ACTIVE account with a matching tokenVersion, and a live
//   session whose 30-minute idle deadline is slid forward by this request; or
// - silent refresh: when the access JWT is missing or expired, a live refresh session
//   issues a new access token on this response (the refresh token is not rotated).
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
    private readonly sessions: AuthSessionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { user?: AuthenticatedUser }>();
    const res = http.getResponse<Response>();
    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    const now = new Date();

    const access = await this.checkAccessToken(cookies[ACCESS_COOKIE_NAME]);

    const refreshToken = cookies[REFRESH_COOKIE_NAME];

    if (access.status === 'VALID') {
      req.user = await this.authenticateAccess(access.claims, res, now);
      // ACC-06: the server just slid the idle deadline forward; slide the cookie with it.
      if (refreshToken) setRefreshCookie(res, refreshToken);
      return true;
    }

    // A forged or malformed token never falls back to the refresh cookie.
    if (access.status === 'INVALID') throw unauthenticated();

    if (!refreshToken) {
      throw access.status === 'EXPIRED' ? sessionExpired() : unauthenticated();
    }

    req.user = await this.silentRefresh(refreshToken, res, now);
    return true;
  }

  private async checkAccessToken(
    token: string | undefined,
  ): Promise<AccessCheck> {
    if (!token) return { status: 'MISSING' };
    try {
      const claims = await this.jwtService.verifyAsync<JwtClaims>(token);
      // Change tokens (ACC-07a) carry an audience; access tokens never do.
      if (claims.aud !== undefined || typeof claims.sid !== 'string') {
        return { status: 'INVALID' };
      }
      return { status: 'VALID', claims };
    } catch (error) {
      return {
        status: error instanceof TokenExpiredError ? 'EXPIRED' : 'INVALID',
      };
    }
  }

  private async authenticateAccess(
    claims: JwtClaims,
    res: Response,
    now: Date,
  ): Promise<AuthenticatedUser> {
    const user = await this.usersService.findForAuth(claims.sub);
    if (
      !user ||
      user.status !== AccountStatus.ACTIVE ||
      user.tokenVersion !== claims.tv
    ) {
      throw unauthenticated();
    }

    if (!(await this.sessions.touch(claims.sid, claims.sub, now))) {
      clearSessionCookies(res);
      throw sessionExpired();
    }

    return {
      id: claims.sub,
      role: user.role,
      sessionId: claims.sid,
      emailVerified: Boolean(user.emailVerifiedAt),
    };
  }

  private async silentRefresh(
    refreshToken: string,
    res: Response,
    now: Date,
  ): Promise<AuthenticatedUser> {
    const session = await this.sessions.touchByRefreshToken(refreshToken, now);
    if (!session) {
      clearSessionCookies(res);
      throw sessionExpired();
    }

    const user = await this.usersService.findForAuth(session.userId);
    if (
      !user ||
      user.status !== AccountStatus.ACTIVE ||
      user.tokenVersion !== session.tokenVersion
    ) {
      await this.sessions.revokeById(session.sessionId, now);
      clearSessionCookies(res);
      throw sessionExpired();
    }

    setSessionCookies(res, {
      accessToken: await signAccessToken(
        this.jwtService,
        user,
        session.sessionId,
      ),
      refreshToken,
    });
    return {
      id: user._id.toString(),
      role: user.role,
      sessionId: session.sessionId,
      emailVerified: Boolean(user.emailVerifiedAt),
    };
  }
}
