import { ExecutionContext } from '@nestjs/common';

import { Role } from '../../../common/enums/shared.enums';
import { sessionExpired, unauthenticated } from '../auth.errors';
import { JwtAuthGuard } from './jwt-auth.guard';
import { OptionalJwtAuthGuard } from './optional-jwt-auth.guard';

describe('OptionalJwtAuthGuard (GEN-10)', () => {
  const guard = new OptionalJwtAuthGuard({} as never, {} as never, {} as never);
  const contextOf = (req: Record<string, unknown>) =>
    ({
      switchToHttp: () => ({ getRequest: () => req, getResponse: () => ({}) }),
    }) as unknown as ExecutionContext;
  const strict = jest.spyOn(JwtAuthGuard.prototype, 'canActivate');

  afterEach(() => strict.mockReset());

  it('lets a guest through without a session, and checks nothing', async () => {
    const req: Record<string, unknown> = { cookies: {} };

    await expect(guard.canActivate(contextOf(req))).resolves.toBe(true);
    expect(req.user).toBeUndefined();
    expect(strict).not.toHaveBeenCalled();
  });

  it('attaches the user of a valid session, through the same checks as JwtAuthGuard', async () => {
    const req: Record<string, unknown> = { cookies: { access_token: 'jwt' } };
    const user = { id: 'u1', role: Role.ADMIN, sessionId: 's1' };
    strict.mockImplementation(async () => {
      req.user = user;
      return true;
    });

    await expect(guard.canActivate(contextOf(req))).resolves.toBe(true);
    expect(req.user).toBe(user);
  });

  it.each([
    ['an expired session', sessionExpired()],
    ['an invalid token', unauthenticated()],
  ])('treats %s as a guest instead of answering 401', async (_name, error) => {
    const req: Record<string, unknown> = {
      cookies: { refresh_token: 'stale' },
    };
    strict.mockRejectedValue(error);

    await expect(guard.canActivate(contextOf(req))).resolves.toBe(true);
    expect(req.user).toBeUndefined();
  });

  it('does not hide a failure that is not about the session', async () => {
    strict.mockRejectedValue(new Error('database down'));

    await expect(
      guard.canActivate(contextOf({ cookies: { access_token: 'jwt' } })),
    ).rejects.toThrow('database down');
  });
});
