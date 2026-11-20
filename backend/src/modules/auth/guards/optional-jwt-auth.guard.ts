import { ExecutionContext, HttpException, Injectable } from '@nestjs/common';
import type { Request } from 'express';

import {
  ACCESS_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
} from '../../../config/business.constants';
import { AuthenticatedUser, JwtAuthGuard } from './jwt-auth.guard';

// GEN-10: public pages that show more to the signed-in author or an admin (hidden content)
// need to know who is asking without requiring a session. Same checks as JwtAuthGuard, so a
// user is attached only for a valid session; without one, or with an expired, revoked or forged
// one, the request goes on as a guest (never a 401 on a public page). Like JwtAuthGuard, a dead
// session's cookies may still be cleared on the response.
@Injectable()
export class OptionalJwtAuthGuard extends JwtAuthGuard {
  override async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    if (!cookies[ACCESS_COOKIE_NAME] && !cookies[REFRESH_COOKIE_NAME]) {
      return true;
    }
    try {
      return await super.canActivate(context);
    } catch (error) {
      // Only the session's own rejections mean "guest"; anything else is a real failure.
      if (!(error instanceof HttpException)) throw error;
      req.user = undefined;
      return true;
    }
  }
}
