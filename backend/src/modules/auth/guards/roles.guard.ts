import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { Role } from '../../../common/enums/shared.enums';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { unauthenticated } from '../auth.errors';
import type { AuthenticatedUser } from './jwt-auth.guard';

// Runs after JwtAuthGuard. The role comes from the freshly loaded account, not the
// client, so a demoted user loses access immediately.
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Role[] | undefined>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!required?.length) return true;

    const user = context
      .switchToHttp()
      .getRequest<{ user?: AuthenticatedUser }>().user;
    if (!user) throw unauthenticated();

    if (!required.includes(user.role)) {
      throw new ForbiddenException({
        statusCode: HttpStatus.FORBIDDEN,
        code: 'FORBIDDEN',
        message: 'You do not have permission to perform this action',
      });
    }
    return true;
  }
}
