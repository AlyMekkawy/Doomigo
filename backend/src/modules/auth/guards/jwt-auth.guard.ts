import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { JwtService, TokenExpiredError } from '@nestjs/jwt';
import type { Request, Response } from 'express';

import { Role } from '../../../common/enums/shared.enums';
import { ACCESS_COOKIE_NAME } from '../../../config/business.constants';
import { AccountStatus } from '../../users/users.enums';
import { UsersService } from '../../users/users.service';
import { AuthSessionsService } from '../auth-sessions.service';
import { clearSessionCookies } from '../auth.cookies';
import {
  accessTokenExpired,
  sessionExpired,
  unauthenticated,
} from '../auth.errors';
import type { JwtClaims } from '../auth.service';

export interface AuthenticatedUser {
  id: string;
  role: Role;
  sessionId: string;
}

export type AuthenticatedRequest = Request & { user: AuthenticatedUser };

// Protects a route and enforces the session contract on every request:
// valid access JWT, ACTIVE account with a matching tokenVersion, and a live
// session whose 30-minute idle deadline is slid forward by this request.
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

    const token = (req.cookies as Record<string, string> | undefined)?.[
      ACCESS_COOKIE_NAME
    ];
    if (!token) throw unauthenticated();

    let claims: JwtClaims;
    try {
      claims = await this.jwtService.verifyAsync<JwtClaims>(token);
    } catch (error) {
      throw error instanceof TokenExpiredError
        ? accessTokenExpired()
        : unauthenticated();
    }

    const user = await this.usersService.findForAuth(claims.sub);
    if (
      !user ||
      user.status !== AccountStatus.ACTIVE ||
      user.tokenVersion !== claims.tv
    ) {
      throw unauthenticated();
    }

    if (!(await this.sessions.touch(claims.sid, claims.sub, new Date()))) {
      clearSessionCookies(res);
      throw sessionExpired();
    }

    req.user = { id: claims.sub, role: user.role, sessionId: claims.sid };
    return true;
  }
}
