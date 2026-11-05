import { ConflictException, HttpStatus } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { compare, hash } from 'bcryptjs';
import { Types } from 'mongoose';

import { Role } from '../../common/enums/shared.enums';
import { AccountStatus } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { AuthSessionsService } from './auth-sessions.service';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';

describe('AuthService', () => {
  let service: AuthService;
  const usersService = {
    createTraveler: jest.fn(),
    findByEmailForLogin: jest.fn(),
    recordFailedLogin: jest.fn(),
    recordSuccessfulLogin: jest.fn(),
    findForAuth: jest.fn(),
  };
  const jwtService = { signAsync: jest.fn(), verify: jest.fn() };
  const sessions = {
    create: jest.fn(),
    rotate: jest.fn(),
    revokeById: jest.fn(),
    revokeByRefreshToken: jest.fn(),
  };

  const dto: RegisterDto = {
    name: 'Jane Traveler',
    email: 'jane@example.com',
    password: 'secret123',
    acceptedTerms: true,
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: usersService },
        { provide: JwtService, useValue: jwtService },
        { provide: AuthSessionsService, useValue: sessions },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  it('stores a bcrypt hash and consent time, never the plaintext password, and passes no role', async () => {
    const id = new Types.ObjectId();
    const createdAt = new Date();
    usersService.createTraveler.mockImplementation(
      async ({ termsAcceptedAt, ...input }) => ({
        _id: id,
        ...input,
        termsConsent: { acceptedAt: termsAcceptedAt, revokedAt: null },
        role: Role.TRAVELER,
        createdAt,
      }),
    );

    const before = new Date();
    const result = await service.register(dto);

    const input = usersService.createTraveler.mock.calls[0][0];
    expect(Object.keys(input).sort()).toEqual([
      'email',
      'name',
      'passwordHash',
      'termsAcceptedAt',
    ]);
    expect(input.termsAcceptedAt).toBeInstanceOf(Date);
    expect(input.termsAcceptedAt.getTime()).toBeGreaterThanOrEqual(
      before.getTime(),
    );
    expect(input.passwordHash).not.toBe(dto.password);
    await expect(compare(dto.password, input.passwordHash)).resolves.toBe(true);

    expect(result).toEqual({
      id: id.toString(),
      name: dto.name,
      email: dto.email,
      role: Role.TRAVELER,
      termsAcceptedAt: input.termsAcceptedAt,
      createdAt,
    });
  });

  it('propagates EMAIL_TAKEN conflicts', async () => {
    usersService.createTraveler.mockRejectedValue(
      new ConflictException({ code: 'EMAIL_TAKEN' }),
    );

    await expect(service.register(dto)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  describe('login', () => {
    const password = 'secret123';
    let passwordHash: string;

    beforeAll(async () => {
      passwordHash = await hash(password, 4);
    });

    const account = (overrides: Record<string, unknown> = {}) => ({
      _id: new Types.ObjectId(),
      name: 'Jane',
      email: 'jane@example.com',
      role: Role.ADMIN,
      status: AccountStatus.ACTIVE,
      lockedUntil: null,
      tokenVersion: 2,
      passwordHash,
      ...overrides,
    });

    const statusOf = (promise: Promise<unknown>) =>
      promise.then(
        () => 'resolved',
        (e: { getStatus: () => number; getResponse: () => unknown }) => ({
          status: e.getStatus(),
          body: e.getResponse(),
        }),
      );

    it('creates a session, signs { sub, role, tv, sid } and resets the counter on success', async () => {
      const user = account();
      usersService.findByEmailForLogin.mockResolvedValue(user);
      sessions.create.mockResolvedValue({ sessionId: 'sid-1', refreshToken: 'refresh-raw' });
      jwtService.signAsync.mockResolvedValue('jwt');

      const result = await service.login({ email: user.email, password });

      expect(sessions.create).toHaveBeenCalledWith(user._id, 2, expect.any(Date));
      expect(jwtService.signAsync).toHaveBeenCalledWith({
        sub: user._id.toString(),
        role: Role.ADMIN,
        tv: 2,
        sid: 'sid-1',
      });
      expect(usersService.recordSuccessfulLogin).toHaveBeenCalledWith(
        user._id,
        expect.any(Date),
      );
      expect(result).toEqual({
        tokens: { accessToken: 'jwt', refreshToken: 'refresh-raw' },
        user: { id: user._id.toString(), name: 'Jane', email: user.email, role: Role.ADMIN },
      });
    });

    it.each([
      ['unknown', null],
      ['deactivated', { status: AccountStatus.DEACTIVATED }],
    ])('returns the generic 401 for a %s account without counting', async (_l, overrides) => {
      usersService.findByEmailForLogin.mockResolvedValue(
        overrides ? account(overrides) : null,
      );

      const outcome = await statusOf(service.login({ email: 'x@y.z', password }));

      expect(outcome).toEqual({
        status: HttpStatus.UNAUTHORIZED,
        body: expect.objectContaining({ message: 'Invalid email or password' }),
      });
      expect(usersService.recordFailedLogin).not.toHaveBeenCalled();
    });

    it('returns 423 while locked without checking the password', async () => {
      const lockedUntil = new Date(Date.now() + 60_000);
      usersService.findByEmailForLogin.mockResolvedValue(account({ lockedUntil }));

      const outcome = await statusOf(service.login({ email: 'x@y.z', password }));

      expect(outcome).toEqual({
        status: HttpStatus.LOCKED,
        body: expect.objectContaining({ code: 'ACCOUNT_LOCKED' }),
      });
      expect(usersService.recordFailedLogin).not.toHaveBeenCalled();
      expect(usersService.recordSuccessfulLogin).not.toHaveBeenCalled();
    });

    it.each([
      [false, HttpStatus.UNAUTHORIZED],
      [true, HttpStatus.LOCKED],
    ])('a wrong password that locks=%s returns %s', async (locked, status) => {
      usersService.findByEmailForLogin.mockResolvedValue(account());
      usersService.recordFailedLogin.mockResolvedValue(
        locked
          ? { locked: true, lockedUntil: new Date() }
          : { locked: false, lockedUntil: null },
      );

      const outcome = await statusOf(service.login({ email: 'x@y.z', password: 'nope1234' }));

      expect(outcome).toEqual(expect.objectContaining({ status }));
      expect(jwtService.signAsync).not.toHaveBeenCalled();
    });

    it('reveals a suspension only with correct credentials and does not reset the counter', async () => {
      usersService.findByEmailForLogin.mockResolvedValue(
        account({ status: AccountStatus.SUSPENDED }),
      );

      const outcome = await statusOf(service.login({ email: 'x@y.z', password }));

      expect(outcome).toEqual({
        status: HttpStatus.FORBIDDEN,
        body: expect.objectContaining({ code: 'ACCOUNT_SUSPENDED', message: 'Account suspended' }),
      });
      expect(usersService.recordSuccessfulLogin).not.toHaveBeenCalled();
      expect(jwtService.signAsync).not.toHaveBeenCalled();
    });
  });

  describe('refresh', () => {
    const userId = new Types.ObjectId();
    const rotated = {
      sessionId: 'sid-1',
      userId,
      tokenVersion: 0,
      refreshToken: 'new-refresh',
    };
    const activeUser = {
      _id: userId,
      name: 'Jane',
      email: 'jane@example.com',
      role: Role.TRAVELER,
      status: AccountStatus.ACTIVE,
      tokenVersion: 0,
    };

    const code = (promise: Promise<unknown>) =>
      promise.then(
        () => 'resolved',
        (e: { getResponse: () => { code: string } }) => e.getResponse().code,
      );

    it('issues a new access token for the rotated session', async () => {
      sessions.rotate.mockResolvedValue(rotated);
      usersService.findForAuth.mockResolvedValue(activeUser);
      jwtService.signAsync.mockResolvedValue('jwt');

      const result = await service.refresh('old-refresh');

      expect(result.tokens).toEqual({ accessToken: 'jwt', refreshToken: 'new-refresh' });
      expect(jwtService.signAsync).toHaveBeenCalledWith(
        expect.objectContaining({ sub: userId.toString(), sid: 'sid-1', tv: 0 }),
      );
    });

    it.each([
      ['missing', undefined],
      ['dead or reused', 'stale'],
    ])('rejects a %s refresh token with SESSION_EXPIRED', async (_l, token) => {
      sessions.rotate.mockResolvedValue(null);

      await expect(code(service.refresh(token))).resolves.toBe('SESSION_EXPIRED');
    });

    it.each([
      ['suspended', { status: AccountStatus.SUSPENDED }],
      ['token version bumped', { tokenVersion: 1 }],
    ])('revokes the session when the account is %s', async (_l, change) => {
      sessions.rotate.mockResolvedValue(rotated);
      usersService.findForAuth.mockResolvedValue({ ...activeUser, ...change });

      await expect(code(service.refresh('old-refresh'))).resolves.toBe('SESSION_EXPIRED');
      expect(sessions.revokeById).toHaveBeenCalledWith('sid-1', expect.any(Date));
      expect(jwtService.signAsync).not.toHaveBeenCalled();
    });
  });

  describe('logout', () => {
    it('revokes by refresh token and by the access token session id', async () => {
      jwtService.verify.mockReturnValue({ sid: 'sid-1' });

      await service.logout('refresh-raw', 'access-jwt');

      expect(sessions.revokeByRefreshToken).toHaveBeenCalledWith('refresh-raw', expect.any(Date));
      expect(jwtService.verify).toHaveBeenCalledWith('access-jwt', { ignoreExpiration: true });
      expect(sessions.revokeById).toHaveBeenCalledWith('sid-1', expect.any(Date));
    });

    it('succeeds without cookies or with a forged access token', async () => {
      jwtService.verify.mockImplementation(() => {
        throw new Error('invalid signature');
      });

      await expect(service.logout(undefined, undefined)).resolves.toBeUndefined();
      await expect(service.logout(undefined, 'forged')).resolves.toBeUndefined();
      expect(sessions.revokeById).not.toHaveBeenCalled();
      expect(sessions.revokeByRefreshToken).not.toHaveBeenCalled();
    });
  });
});
