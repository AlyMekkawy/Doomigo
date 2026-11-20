import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';

import { emailNotVerified, unauthenticated } from '../auth.errors';
import type { AuthenticatedUser } from './jwt-auth.guard';

// ACC-02: booking is blocked until the email is verified. Runs after JwtAuthGuard, which
// loads emailVerified from the account on every request, so verifying takes effect at once.
// Every endpoint that creates a hold, a booking or a payment must use it:
//   @UseGuards(JwtAuthGuard, RolesGuard, EmailVerifiedGuard)
@Injectable()
export class EmailVerifiedGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const user = context
      .switchToHttp()
      .getRequest<{ user?: AuthenticatedUser }>().user;
    if (!user) throw unauthenticated();
    if (user.emailVerified !== true) throw emailNotVerified();
    return true;
  }
}
