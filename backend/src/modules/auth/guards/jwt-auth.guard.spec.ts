import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { JsonWebTokenError, TokenExpiredError } from '@nestjs/jwt';
import { Types } from 'mongoose';

import { Role } from '../../../common/enums/shared.enums';
import { AccountStatus } from '../../users/users.enums';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard', () => {
  const jwtService = { verifyAsync: jest.fn() };
  const usersService = { findForAuth: jest.fn() };
  const sessions = { touch: jest.fn() };
  const guard = new JwtAuthGuard(
    jwtService as never,
    usersService as never,
    sessions as never,
  );

  const userId = new Types.ObjectId();
  const claims = { sub: userId.toString(), role: Role.TRAVELER, tv: 0, sid: 'sid-1' };
  const activeUser = {
    _id: userId,
    role: Role.TRAVELER,
    status: AccountStatus.ACTIVE,
    tokenVersion: 0,
  };

  const context = (cookies: Record<string, string> = { access_token: 'jwt' }) => {
    const req: Record<string, unknown> = { cookies };
    const res = { clearCookie: jest.fn() };
    const ctx = {
      switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
    } as unknown as ExecutionContext;
    return { ctx, req, res };
  };

  const codeOf = async (ctx: ExecutionContext) => {
    try {
      await guard.canActivate(ctx);
      return 'allowed';
    } catch (e) {
      expect(e).toBeInstanceOf(UnauthorizedException);
      return ((e as UnauthorizedException).getResponse() as { code: string }).code;
    }
  };

  beforeEach(() => {
    jest.resetAllMocks();
    jwtService.verifyAsync.mockResolvedValue(claims);
    usersService.findForAuth.mockResolvedValue(activeUser);
    sessions.touch.mockResolvedValue(true);
  });

  it('allows a live session, slides it and attaches the user', async () => {
    const { ctx, req } = context();

    await expect(guard.canActivate(ctx)).resolves.toBe(true);

    expect(sessions.touch).toHaveBeenCalledWith('sid-1', claims.sub, expect.any(Date));
    expect(req.user).toEqual({ id: claims.sub, role: Role.TRAVELER, sessionId: 'sid-1' });
  });

  it('rejects a request without the access cookie', async () => {
    await expect(codeOf(context({}).ctx)).resolves.toBe('UNAUTHENTICATED');
  });

  it('distinguishes an expired access token from an invalid one', async () => {
    jwtService.verifyAsync.mockRejectedValueOnce(new TokenExpiredError('jwt expired', new Date()));
    await expect(codeOf(context().ctx)).resolves.toBe('ACCESS_TOKEN_EXPIRED');

    jwtService.verifyAsync.mockRejectedValueOnce(new JsonWebTokenError('invalid signature'));
    await expect(codeOf(context().ctx)).resolves.toBe('UNAUTHENTICATED');
  });

  it.each([
    ['missing', null],
    ['suspended', { ...activeUser, status: AccountStatus.SUSPENDED }],
    ['deactivated', { ...activeUser, status: AccountStatus.DEACTIVATED }],
    ['on a newer token version', { ...activeUser, tokenVersion: 1 }],
  ])('rejects a user who is %s without touching the session', async (_l, user) => {
    usersService.findForAuth.mockResolvedValue(user);

    await expect(codeOf(context().ctx)).resolves.toBe('UNAUTHENTICATED');
    expect(sessions.touch).not.toHaveBeenCalled();
  });

  it('rejects a revoked or idle-expired session and clears the cookies', async () => {
    sessions.touch.mockResolvedValue(false);
    const { ctx, res } = context();

    await expect(codeOf(ctx)).resolves.toBe('SESSION_EXPIRED');
    expect(res.clearCookie).toHaveBeenCalledWith('access_token', expect.anything());
    expect(res.clearCookie).toHaveBeenCalledWith('refresh_token', expect.anything());
  });
});
