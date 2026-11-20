import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';

import { Role } from '../../../common/enums/shared.enums';
import { EmailVerifiedGuard } from './email-verified.guard';
import type { AuthenticatedUser } from './jwt-auth.guard';

describe('EmailVerifiedGuard (ACC-02)', () => {
  const guard = new EmailVerifiedGuard();
  const context = (user?: AuthenticatedUser) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    }) as unknown as ExecutionContext;
  const traveler = (emailVerified?: boolean): AuthenticatedUser => ({
    id: 'u1',
    role: Role.TRAVELER,
    sessionId: 's1',
    emailVerified,
  });

  it('allows a user whose email is verified', () => {
    expect(guard.canActivate(context(traveler(true)))).toBe(true);
  });

  it.each([
    ['unverified', false],
    ['without a verification flag', undefined],
  ])('blocks a %s user with 403 EMAIL_NOT_VERIFIED', (_label, verified) => {
    const error = (() => {
      try {
        guard.canActivate(context(traveler(verified)));
      } catch (caught) {
        return caught as ForbiddenException;
      }
      throw new Error('expected the guard to throw');
    })();

    expect(error).toBeInstanceOf(ForbiddenException);
    expect(error.getResponse()).toEqual(
      expect.objectContaining({ statusCode: 403, code: 'EMAIL_NOT_VERIFIED' }),
    );
  });

  it('rejects a request without an authenticated user', () => {
    expect(() => guard.canActivate(context())).toThrow(UnauthorizedException);
  });
});
