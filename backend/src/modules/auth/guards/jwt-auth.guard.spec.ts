import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { JsonWebTokenError, TokenExpiredError } from '@nestjs/jwt';
import { Types } from 'mongoose';

import { Role } from '../../../common/enums/shared.enums';
import { AccountStatus } from '../../users/users.enums';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard', () => {
  const jwtService = { verifyAsync: jest.fn(), signAsync: jest.fn() };
  const usersService = { findForAuth: jest.fn() };
  const sessions = {
    touch: jest.fn(),
    touchByRefreshToken: jest.fn(),
    revokeById: jest.fn(),
  };
  const guard = new JwtAuthGuard(
    jwtService as never,
    usersService as never,
    sessions as never,
  );

  const userId = new Types.ObjectId();
  const claims = {
    sub: userId.toString(),
    role: Role.TRAVELER,
    tv: 0,
    sid: 'sid-1',
  };
  const activeUser = {
    _id: userId,
    role: Role.TRAVELER,
    status: AccountStatus.ACTIVE,
    tokenVersion: 0,
  };
  const liveSession = { sessionId: 'sid-1', userId, tokenVersion: 0 };

  const context = (
    cookies: Record<string, string> = { access_token: 'jwt' },
  ) => {
    const req: Record<string, unknown> = { cookies };
    const res = { clearCookie: jest.fn(), cookie: jest.fn() };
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
      return ((e as UnauthorizedException).getResponse() as { code: string })
        .code;
    }
  };

  const expired = () => new TokenExpiredError('jwt expired', new Date());

  beforeEach(() => {
    jest.resetAllMocks();
    jwtService.verifyAsync.mockResolvedValue(claims);
    jwtService.signAsync.mockResolvedValue('new-access');
    usersService.findForAuth.mockResolvedValue(activeUser);
    sessions.touch.mockResolvedValue(true);
    sessions.touchByRefreshToken.mockResolvedValue(liveSession);
  });

  describe('valid access token', () => {
    it('attaches emailVerified from the freshly loaded account (ACC-02)', async () => {
      usersService.findForAuth.mockResolvedValue({
        ...activeUser,
        emailVerifiedAt: new Date(),
      });
      const { ctx, req } = context();

      await expect(guard.canActivate(ctx)).resolves.toBe(true);

      expect(req.user).toEqual(
        expect.objectContaining({ emailVerified: true }),
      );
    });

    it('allows a live session, slides it and attaches the user', async () => {
      const { ctx, req, res } = context();

      await expect(guard.canActivate(ctx)).resolves.toBe(true);

      expect(sessions.touch).toHaveBeenCalledWith(
        'sid-1',
        claims.sub,
        expect.any(Date),
      );
      expect(req.user).toEqual({
        id: claims.sub,
        role: Role.TRAVELER,
        sessionId: 'sid-1',
        emailVerified: false,
      });
      expect(res.cookie).not.toHaveBeenCalled();
    });

    it('re-sends the refresh cookie with a fresh 30-minute lifetime (ACC-06)', async () => {
      const { ctx, res } = context({
        access_token: 'jwt',
        refresh_token: 'refresh-raw',
      });

      await expect(guard.canActivate(ctx)).resolves.toBe(true);

      expect(res.cookie).toHaveBeenCalledTimes(1);
      expect(res.cookie).toHaveBeenCalledWith(
        'refresh_token',
        'refresh-raw',
        expect.objectContaining({ maxAge: 30 * 60_000, httpOnly: true }),
      );
    });

    it('does not re-send the refresh cookie when the session is rejected', async () => {
      sessions.touch.mockResolvedValue(false);
      const { ctx, res } = context({
        access_token: 'jwt',
        refresh_token: 'refresh-raw',
      });

      await expect(codeOf(ctx)).resolves.toBe('SESSION_EXPIRED');
      expect(res.cookie).not.toHaveBeenCalled();
    });

    it.each([
      ['missing', null],
      ['suspended', { ...activeUser, status: AccountStatus.SUSPENDED }],
      ['deactivated', { ...activeUser, status: AccountStatus.DEACTIVATED }],
      ['on a newer token version', { ...activeUser, tokenVersion: 1 }],
    ])(
      'rejects a user who is %s without touching the session',
      async (_l, user) => {
        usersService.findForAuth.mockResolvedValue(user);

        await expect(codeOf(context().ctx)).resolves.toBe('UNAUTHENTICATED');
        expect(sessions.touch).not.toHaveBeenCalled();
      },
    );

    it('rejects a revoked or idle-expired session and clears the cookies', async () => {
      sessions.touch.mockResolvedValue(false);
      const { ctx, res } = context();

      await expect(codeOf(ctx)).resolves.toBe('SESSION_EXPIRED');
      expect(res.clearCookie).toHaveBeenCalledWith(
        'access_token',
        expect.anything(),
      );
      expect(res.clearCookie).toHaveBeenCalledWith(
        'refresh_token',
        expect.anything(),
      );
    });

    it('rejects a password-change token used as an access token', async () => {
      jwtService.verifyAsync.mockResolvedValue({
        sub: claims.sub,
        tv: 0,
        aud: 'password-change',
      });

      await expect(codeOf(context().ctx)).resolves.toBe('UNAUTHENTICATED');
    });
  });

  describe('silent refresh', () => {
    it.each([
      ['expired', { access_token: 'old', refresh_token: 'refresh-raw' }],
      ['missing', { refresh_token: 'refresh-raw' }],
    ])(
      'renews an %s access token from a live refresh session',
      async (_l, cookies) => {
        jwtService.verifyAsync.mockRejectedValue(expired());
        const { ctx, req, res } = context(cookies);

        await expect(guard.canActivate(ctx)).resolves.toBe(true);

        expect(sessions.touchByRefreshToken).toHaveBeenCalledWith(
          'refresh-raw',
          expect.any(Date),
        );
        expect(jwtService.signAsync).toHaveBeenCalledWith(
          expect.objectContaining({ sub: claims.sub, tv: 0, sid: 'sid-1' }),
        );
        expect(res.cookie).toHaveBeenCalledWith(
          'access_token',
          'new-access',
          expect.anything(),
        );
        // Same refresh token, re-set with a fresh lifetime (no rotation).
        expect(res.cookie).toHaveBeenCalledWith(
          'refresh_token',
          'refresh-raw',
          expect.anything(),
        );
        expect(req.user).toEqual({
          id: claims.sub,
          role: Role.TRAVELER,
          sessionId: 'sid-1',
          emailVerified: false,
        });
      },
    );

    it('requires a new login when the refresh session is gone', async () => {
      jwtService.verifyAsync.mockRejectedValue(expired());
      sessions.touchByRefreshToken.mockResolvedValue(null);
      const { ctx, res } = context({
        access_token: 'old',
        refresh_token: 'stale',
      });

      await expect(codeOf(ctx)).resolves.toBe('SESSION_EXPIRED');
      expect(res.clearCookie).toHaveBeenCalledWith(
        'refresh_token',
        expect.anything(),
      );
      expect(res.cookie).not.toHaveBeenCalled();
    });

    it.each([
      ['suspended', { ...activeUser, status: AccountStatus.SUSPENDED }],
      ['on a newer token version', { ...activeUser, tokenVersion: 1 }],
    ])('revokes the session of a user who is %s', async (_l, user) => {
      jwtService.verifyAsync.mockRejectedValue(expired());
      usersService.findForAuth.mockResolvedValue(user);

      await expect(codeOf(context({ refresh_token: 'r' }).ctx)).resolves.toBe(
        'SESSION_EXPIRED',
      );
      expect(sessions.revokeById).toHaveBeenCalledWith(
        'sid-1',
        expect.any(Date),
      );
      expect(jwtService.signAsync).not.toHaveBeenCalled();
    });

    it('distinguishes an expired token without refresh cookie from no token at all', async () => {
      jwtService.verifyAsync.mockRejectedValue(expired());
      await expect(codeOf(context({ access_token: 'old' }).ctx)).resolves.toBe(
        'SESSION_EXPIRED',
      );
      await expect(codeOf(context({}).ctx)).resolves.toBe('UNAUTHENTICATED');
    });

    it('never falls back to the refresh cookie for a forged access token', async () => {
      jwtService.verifyAsync.mockRejectedValue(
        new JsonWebTokenError('invalid signature'),
      );

      const ctx = context({ access_token: 'forged', refresh_token: 'r' }).ctx;
      await expect(codeOf(ctx)).resolves.toBe('UNAUTHENTICATED');
      expect(sessions.touchByRefreshToken).not.toHaveBeenCalled();
    });
  });
});
