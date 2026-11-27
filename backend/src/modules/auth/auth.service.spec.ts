import { ConflictException, HttpStatus } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { compare, hash } from 'bcryptjs';
import { ClientSession, Types } from 'mongoose';

import { Role } from '../../common/enums/shared.enums';
import { PASSWORD_RULE } from '../../config/business.constants';
import { AccountStatus, ProviderType } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { AuthSessionsService } from './auth-sessions.service';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { EmailVerificationService } from './email-verification.service';

describe('AuthService', () => {
  let service: AuthService;
  const usersService = {
    createTraveler: jest.fn(),
    findByEmailForLogin: jest.fn(),
    reserveLoginAttempt: jest.fn(),
    recordFailedLogin: jest.fn(),
    recordSuccessfulLogin: jest.fn(),
    findLockEnd: jest.fn(),
    findForAuth: jest.fn(),
    findForPasswordChange: jest.fn(),
    adminResetPassword: jest.fn(),
    createModerator: jest.fn(),
    suspendAccount: jest.fn(),
    reactivateAccount: jest.fn(),
    completePasswordChange: jest.fn(),
    changePassword: jest.fn(),
    getDeactivationHandlers: jest.fn(),
    deactivateOwnAccount: jest.fn(),
  };
  // ACC-12: the deactivation transaction.
  const txSession = {
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    abortTransaction: jest.fn(),
    inTransaction: jest.fn(),
    endSession: jest.fn(),
  };
  const connection = { startSession: jest.fn() };
  const jwtService = {
    signAsync: jest.fn(),
    verify: jest.fn(),
    verifyAsync: jest.fn(),
  };
  const sessions = {
    create: jest.fn(),
    revokeById: jest.fn(),
    revokeByRefreshToken: jest.fn(),
    revokeAllForUser: jest.fn(),
    rebindAfterPasswordChange: jest.fn(),
  };
  const emailVerification = {
    create: jest.fn(),
    sendAfterRegistration: jest.fn(),
  };
  const verificationRecord = {
    tokenHash: 'hash-of-token',
    expiresAt: new Date('2030-01-02T00:00:00Z'),
    sentAt: new Date('2030-01-01T00:00:00Z'),
  };

  const dto: RegisterDto = {
    name: 'Jane Traveler',
    email: 'jane@example.com',
    password: 'secret123',
    acceptedTerms: true,
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    // ACC-05 defaults: an attempt is available and the account is not locked meanwhile.
    usersService.reserveLoginAttempt.mockResolvedValue({
      reserved: true,
      attempt: 1,
    });
    usersService.recordSuccessfulLogin.mockResolvedValue(true);
    emailVerification.create.mockReturnValue({
      token: 'plain-token',
      record: verificationRecord,
    });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: usersService },
        { provide: JwtService, useValue: jwtService },
        { provide: AuthSessionsService, useValue: sessions },
        { provide: EmailVerificationService, useValue: emailVerification },
        { provide: getConnectionToken(), useValue: connection },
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
      'emailVerification',
      'name',
      'passwordHash',
      'termsAcceptedAt',
    ]);
    // ACC-02: the account stores only the token's hash; the plain token is only emailed.
    expect(input.emailVerification).toBe(verificationRecord);
    expect(emailVerification.sendAfterRegistration).toHaveBeenCalledWith(
      expect.objectContaining({ email: dto.email, name: dto.name }),
      'plain-token',
    );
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
      emailVerified: false,
    });
  });

  it('propagates EMAIL_TAKEN conflicts without sending a verification email', async () => {
    usersService.createTraveler.mockRejectedValue(
      new ConflictException({ code: 'EMAIL_TAKEN' }),
    );

    await expect(service.register(dto)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(emailVerification.sendAfterRegistration).not.toHaveBeenCalled();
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
      mustChangePassword: false,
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
      sessions.create.mockResolvedValue({
        sessionId: 'sid-1',
        refreshToken: 'refresh-raw',
      });
      jwtService.signAsync.mockResolvedValue('jwt');

      const result = await service.login({ email: user.email, password });

      expect(sessions.create).toHaveBeenCalledWith(
        user._id,
        2,
        expect.any(Date),
      );
      expect(jwtService.signAsync).toHaveBeenCalledWith({
        sub: user._id.toString(),
        role: Role.ADMIN,
        tv: 2,
        sid: 'sid-1',
      });
      expect(usersService.reserveLoginAttempt).toHaveBeenCalledWith(
        user._id,
        expect.any(Date),
      );
      expect(usersService.recordSuccessfulLogin).toHaveBeenCalledWith(
        user._id,
        expect.any(Date),
        { markLogin: true },
      );
      expect(result).toEqual({
        kind: 'SESSION',
        tokens: { accessToken: 'jwt', refreshToken: 'refresh-raw' },
        user: {
          id: user._id.toString(),
          name: 'Jane',
          email: user.email,
          role: Role.ADMIN,
          emailVerified: false,
          provider: null,
        },
      });
    });

    it('reports a verified email in the login response (ACC-02)', async () => {
      const user = account({ emailVerifiedAt: new Date() });
      usersService.findByEmailForLogin.mockResolvedValue(user);
      sessions.create.mockResolvedValue({
        sessionId: 'sid',
        refreshToken: 'refresh-raw',
      });
      jwtService.signAsync.mockResolvedValue('jwt');

      const result = await service.login({ email: user.email, password });

      expect(result).toEqual(
        expect.objectContaining({
          kind: 'SESSION',
          user: expect.objectContaining({ emailVerified: true }),
        }),
      );
    });

    it.each([
      ['unknown', null],
      ['deactivated', { status: AccountStatus.DEACTIVATED }],
    ])(
      'returns the generic 401 for a %s account without counting',
      async (_l, overrides) => {
        usersService.findByEmailForLogin.mockResolvedValue(
          overrides ? account(overrides) : null,
        );

        const outcome = await statusOf(
          service.login({ email: 'x@y.z', password }),
        );

        expect(outcome).toEqual({
          status: HttpStatus.UNAUTHORIZED,
          body: expect.objectContaining({
            message: 'Invalid email or password',
          }),
        });
        expect(usersService.recordFailedLogin).not.toHaveBeenCalled();
      },
    );

    it('returns 423 while locked without checking the password', async () => {
      const lockedUntil = new Date(Date.now() + 60_000);
      usersService.findByEmailForLogin.mockResolvedValue(
        account({ lockedUntil }),
      );

      const outcome = await statusOf(
        service.login({ email: 'x@y.z', password }),
      );

      expect(outcome).toEqual({
        status: HttpStatus.LOCKED,
        body: expect.objectContaining({ code: 'ACCOUNT_LOCKED' }),
      });
      expect(usersService.reserveLoginAttempt).not.toHaveBeenCalled();
      expect(usersService.recordFailedLogin).not.toHaveBeenCalled();
      expect(usersService.recordSuccessfulLogin).not.toHaveBeenCalled();
    });

    it.each([
      [false, HttpStatus.UNAUTHORIZED],
      [true, HttpStatus.LOCKED],
    ])('a wrong password that locks=%s returns %s', async (locked, status) => {
      usersService.findByEmailForLogin.mockResolvedValue(account());
      usersService.reserveLoginAttempt.mockResolvedValue({
        reserved: true,
        attempt: 5,
      });
      usersService.recordFailedLogin.mockResolvedValue(
        locked
          ? { locked: true, lockedUntil: new Date() }
          : { locked: false, lockedUntil: null },
      );

      const outcome = await statusOf(
        service.login({ email: 'x@y.z', password: 'nope1234' }),
      );

      expect(outcome).toEqual(expect.objectContaining({ status }));
      expect(usersService.recordFailedLogin).toHaveBeenCalledWith(
        expect.any(Types.ObjectId),
        5,
        expect.any(Date),
      );
      expect(jwtService.signAsync).not.toHaveBeenCalled();
    });

    it('returns 423 without checking the password when no attempt can be reserved (ACC-05)', async () => {
      const lockedUntil = new Date(Date.now() + 60_000);
      usersService.findByEmailForLogin.mockResolvedValue(account());
      usersService.reserveLoginAttempt.mockResolvedValue({
        reserved: false,
        lockedUntil,
      });

      const outcome = await statusOf(
        service.login({ email: 'x@y.z', password }),
      );

      expect(outcome).toEqual({
        status: HttpStatus.LOCKED,
        body: expect.objectContaining({ details: { lockedUntil } }),
      });
      expect(usersService.recordSuccessfulLogin).not.toHaveBeenCalled();
      expect(sessions.create).not.toHaveBeenCalled();
    });

    it('rejects a correct password when a parallel attempt locked the account meanwhile (ACC-05)', async () => {
      const lockedUntil = new Date(Date.now() + 60_000);
      usersService.findByEmailForLogin.mockResolvedValue(account());
      usersService.recordSuccessfulLogin.mockResolvedValue(false);
      usersService.findLockEnd.mockResolvedValue(lockedUntil);

      const outcome = await statusOf(
        service.login({ email: 'x@y.z', password }),
      );

      expect(outcome).toEqual({
        status: HttpStatus.LOCKED,
        body: expect.objectContaining({ details: { lockedUntil } }),
      });
      expect(sessions.create).not.toHaveBeenCalled();
      expect(jwtService.signAsync).not.toHaveBeenCalled();
    });

    it('reveals a suspension only with correct credentials, releasing the attempt without marking a login', async () => {
      usersService.findByEmailForLogin.mockResolvedValue(
        account({ status: AccountStatus.SUSPENDED }),
      );

      const outcome = await statusOf(
        service.login({ email: 'x@y.z', password }),
      );

      expect(outcome).toEqual({
        status: HttpStatus.FORBIDDEN,
        body: expect.objectContaining({
          code: 'ACCOUNT_SUSPENDED',
          message: 'Account suspended',
        }),
      });
      expect(usersService.recordSuccessfulLogin).toHaveBeenCalledWith(
        expect.any(Types.ObjectId),
        expect.any(Date),
        { markLogin: false },
      );
      expect(jwtService.signAsync).not.toHaveBeenCalled();
    });

    it('issues only a password-change token for a correct temporary password (ACC-07a)', async () => {
      const user = account({ mustChangePassword: true });
      usersService.findByEmailForLogin.mockResolvedValue(user);
      jwtService.signAsync.mockResolvedValue('change-jwt');

      const result = await service.login({ email: user.email, password });

      expect(result).toEqual({
        kind: 'PASSWORD_CHANGE_REQUIRED',
        changeToken: 'change-jwt',
      });
      expect(jwtService.signAsync).toHaveBeenCalledWith(
        { sub: user._id.toString(), tv: 2 },
        { audience: 'password-change', expiresIn: 600 },
      );
      expect(sessions.create).not.toHaveBeenCalled();
    });
  });

  describe('adminCreateModerator (ACC-13)', () => {
    it('passes a hash of the temporary password, never the password itself', async () => {
      const created = { _id: new Types.ObjectId() };
      usersService.createModerator.mockResolvedValue(created);
      const session = {} as ClientSession;
      const account = {
        name: 'Ali Air',
        email: 'ali@example.com',
        role: Role.AIRLINE_MODERATOR as const,
        providerType: ProviderType.AIRLINE,
        providerId: new Types.ObjectId().toString(),
        assignedBy: new Types.ObjectId().toString(),
      };

      await expect(
        service.adminCreateModerator(
          { ...account, temporaryPassword: 'Temp1234' },
          session,
        ),
      ).resolves.toBe(created);

      const [input, passedSession] = usersService.createModerator.mock
        .calls[0] as [Record<string, unknown>, unknown];
      expect(passedSession).toBe(session);
      expect(input).toEqual({ ...account, passwordHash: expect.any(String) });
      expect(JSON.stringify(input)).not.toContain('Temp1234');
      await expect(
        compare('Temp1234', input.passwordHash as string),
      ).resolves.toBe(true);
    });
  });

  describe('adminResetPassword (ACC-07a)', () => {
    const userId = new Types.ObjectId();

    it('stores a hash of a rule-compliant temporary password and logs the user out everywhere', async () => {
      usersService.adminResetPassword.mockResolvedValue({
        outcome: 'RESET',
        userId,
        role: Role.HOTEL_MODERATOR,
      });

      const result = await service.adminResetPassword(userId.toString());

      expect(result.temporaryPassword).toMatch(PASSWORD_RULE);
      const [id, storedHash] = usersService.adminResetPassword.mock.calls[0];
      expect(id).toBe(userId.toString());
      expect(storedHash).not.toBe(result.temporaryPassword);
      await expect(compare(result.temporaryPassword, storedHash)).resolves.toBe(
        true,
      );
      expect(sessions.revokeAllForUser).toHaveBeenCalledWith(
        userId,
        expect.any(Date),
        undefined,
      );
      expect(result).toEqual(
        expect.objectContaining({ userId, targetRole: Role.HOTEL_MODERATOR }),
      );
    });

    it.each([
      ['NOT_FOUND', HttpStatus.NOT_FOUND],
      ['FORBIDDEN_TARGET', HttpStatus.FORBIDDEN],
    ])('maps %s to %s without touching sessions', async (outcome, status) => {
      usersService.adminResetPassword.mockResolvedValue({ outcome });

      const error = await service.adminResetPassword('x').catch((e) => e);

      expect(error.getStatus()).toBe(status);
      expect(sessions.revokeAllForUser).not.toHaveBeenCalled();
    });
  });

  describe('completePasswordReset (ACC-07a)', () => {
    const userId = new Types.ObjectId();
    const temporary = 'TempPass2345';
    let tempHash: string;

    beforeAll(async () => {
      tempHash = await hash(temporary, 4);
    });

    const pendingUser = (overrides: Record<string, unknown> = {}) => ({
      _id: userId,
      name: 'Jane',
      email: 'jane@example.com',
      role: Role.TRAVELER,
      status: AccountStatus.ACTIVE,
      tokenVersion: 3,
      mustChangePassword: true,
      passwordHash: tempHash,
      ...overrides,
    });

    const statusOf = (promise: Promise<unknown>) =>
      promise.then(
        () => 200,
        (e: { getStatus: () => number }) => e.getStatus(),
      );

    beforeEach(() => {
      jwtService.verifyAsync.mockResolvedValue({
        sub: userId.toString(),
        tv: 3,
      });
      usersService.findForPasswordChange.mockResolvedValue(pendingUser());
      usersService.completePasswordChange.mockResolvedValue(true);
      sessions.create.mockResolvedValue({
        sessionId: 'sid-9',
        refreshToken: 'refresh-raw',
      });
      jwtService.signAsync.mockResolvedValue('access-jwt');
    });

    it('changes the password once and starts a session on the bumped token version', async () => {
      const result = await service.completePasswordReset(
        'change-jwt',
        'brandnew42',
      );

      expect(jwtService.verifyAsync).toHaveBeenCalledWith('change-jwt', {
        audience: 'password-change',
      });
      const [id, tv, newHash] =
        usersService.completePasswordChange.mock.calls[0];
      expect([id, tv]).toEqual([userId.toString(), 3]);
      await expect(compare('brandnew42', newHash)).resolves.toBe(true);
      expect(sessions.create).toHaveBeenCalledWith(userId, 4, expect.any(Date));
      expect(result.tokens).toEqual({
        accessToken: 'access-jwt',
        refreshToken: 'refresh-raw',
      });
    });

    it('rejects a missing or unverifiable change token', async () => {
      await expect(
        statusOf(service.completePasswordReset(undefined, 'brandnew42')),
      ).resolves.toBe(401);

      jwtService.verifyAsync.mockRejectedValue(new Error('jwt expired'));
      await expect(
        statusOf(service.completePasswordReset('bad', 'brandnew42')),
      ).resolves.toBe(401);
      expect(usersService.completePasswordChange).not.toHaveBeenCalled();
    });

    it.each([
      ['no longer pending', { mustChangePassword: false }],
      ['superseded by a newer reset', { tokenVersion: 4 }],
      ['suspended', { status: AccountStatus.SUSPENDED }],
    ])('rejects a token for a user who is %s', async (_l, overrides) => {
      usersService.findForPasswordChange.mockResolvedValue(
        pendingUser(overrides),
      );

      await expect(
        statusOf(service.completePasswordReset('change-jwt', 'brandnew42')),
      ).resolves.toBe(401);
      expect(usersService.completePasswordChange).not.toHaveBeenCalled();
    });

    it('rejects reusing the temporary password', async () => {
      await expect(
        statusOf(service.completePasswordReset('change-jwt', temporary)),
      ).resolves.toBe(400);
      expect(usersService.completePasswordChange).not.toHaveBeenCalled();
    });

    it('rejects when a concurrent request already used the token', async () => {
      usersService.completePasswordChange.mockResolvedValue(false);

      await expect(
        statusOf(service.completePasswordReset('change-jwt', 'brandnew42')),
      ).resolves.toBe(401);
      expect(sessions.create).not.toHaveBeenCalled();
    });
  });

  describe('logout', () => {
    it('revokes by refresh token and by the access token session id', async () => {
      jwtService.verify.mockReturnValue({ sid: 'sid-1' });

      await service.logout('refresh-raw', 'access-jwt');

      expect(sessions.revokeByRefreshToken).toHaveBeenCalledWith(
        'refresh-raw',
        expect.any(Date),
      );
      expect(jwtService.verify).toHaveBeenCalledWith('access-jwt', {
        ignoreExpiration: true,
      });
      expect(sessions.revokeById).toHaveBeenCalledWith(
        'sid-1',
        expect.any(Date),
      );
    });

    it('succeeds without cookies or with a forged access token', async () => {
      jwtService.verify.mockImplementation(() => {
        throw new Error('invalid signature');
      });

      await expect(
        service.logout(undefined, undefined),
      ).resolves.toBeUndefined();
      await expect(
        service.logout(undefined, 'forged'),
      ).resolves.toBeUndefined();
      expect(sessions.revokeById).not.toHaveBeenCalled();
      expect(sessions.revokeByRefreshToken).not.toHaveBeenCalled();
    });
  });

  describe('changePassword (ACC-08)', () => {
    const userId = new Types.ObjectId();
    const current = {
      id: userId.toString(),
      role: Role.TRAVELER,
      sessionId: 'sid-1',
    };
    const currentPassword = 'secret123';
    let currentHash: string;

    beforeAll(async () => {
      currentHash = await hash(currentPassword, 4);
    });

    const account = (overrides: Record<string, unknown> = {}) => ({
      _id: userId,
      name: 'Jane',
      email: 'jane@example.com',
      role: Role.TRAVELER,
      status: AccountStatus.ACTIVE,
      tokenVersion: 5,
      mustChangePassword: false,
      lockedUntil: null,
      passwordHash: currentHash,
      ...overrides,
    });

    const outcome = (promise: Promise<unknown>) =>
      promise.then(
        () => ({ status: 204 }),
        (e: {
          getStatus: () => number;
          getResponse: () => { code?: string; details?: object };
        }) => ({
          status: e.getStatus(),
          code: e.getResponse().code,
          details: e.getResponse().details,
        }),
      );

    beforeEach(() => {
      usersService.findForPasswordChange.mockResolvedValue(account());
      usersService.changePassword.mockResolvedValue(true);
      jwtService.signAsync.mockResolvedValue('new-access');
    });

    it('stores the new hash, keeps this session on the new token version and ends the others', async () => {
      const result = await service.changePassword(current, {
        currentPassword,
        newPassword: 'brandnew42',
      });

      const [id, tv, newHash] = usersService.changePassword.mock.calls[0];
      expect([id, tv]).toEqual([userId.toString(), 5]);
      await expect(compare('brandnew42', newHash)).resolves.toBe(true);
      expect(sessions.rebindAfterPasswordChange).toHaveBeenCalledWith(
        userId,
        'sid-1',
        6,
        expect.any(Date),
      );
      expect(jwtService.signAsync).toHaveBeenCalledWith({
        sub: userId.toString(),
        role: Role.TRAVELER,
        tv: 6,
        sid: 'sid-1',
      });
      expect(result).toEqual({ accessToken: 'new-access' });
    });

    it('reports an incorrect current password as a field error and counts it', async () => {
      usersService.recordFailedLogin.mockResolvedValue({
        locked: false,
        lockedUntil: null,
      });

      const res = await outcome(
        service.changePassword(current, {
          currentPassword: 'wrong-pass1',
          newPassword: 'brandnew42',
        }),
      );

      expect(res).toEqual({
        status: 400,
        code: 'VALIDATION_FAILED',
        details: { currentPassword: ['Current password is incorrect'] },
      });
      expect(usersService.recordFailedLogin).toHaveBeenCalledWith(
        userId,
        1,
        expect.any(Date),
      );
      expect(usersService.changePassword).not.toHaveBeenCalled();
      expect(sessions.revokeAllForUser).not.toHaveBeenCalled();
    });

    it('locks and logs out everywhere when no attempt can be reserved (ACC-05)', async () => {
      usersService.reserveLoginAttempt.mockResolvedValue({
        reserved: false,
        lockedUntil: new Date(Date.now() + 60_000),
      });

      const res = await outcome(
        service.changePassword(current, {
          currentPassword,
          newPassword: 'brandnew42',
        }),
      );

      expect(res).toEqual(
        expect.objectContaining({ status: 423, code: 'ACCOUNT_LOCKED' }),
      );
      expect(sessions.revokeAllForUser).toHaveBeenCalledWith(
        userId,
        expect.any(Date),
      );
      expect(usersService.changePassword).not.toHaveBeenCalled();
    });

    it('refuses a correct current password when a parallel guess locked the account meanwhile', async () => {
      usersService.recordSuccessfulLogin.mockResolvedValue(false);
      usersService.findLockEnd.mockResolvedValue(new Date(Date.now() + 60_000));

      const res = await outcome(
        service.changePassword(current, {
          currentPassword,
          newPassword: 'brandnew42',
        }),
      );

      expect(res).toEqual(
        expect.objectContaining({ status: 423, code: 'ACCOUNT_LOCKED' }),
      );
      expect(sessions.revokeAllForUser).toHaveBeenCalledWith(
        userId,
        expect.any(Date),
      );
      expect(usersService.changePassword).not.toHaveBeenCalled();
    });

    it('locks and logs out everywhere on the failure that reaches the limit', async () => {
      usersService.recordFailedLogin.mockResolvedValue({
        locked: true,
        lockedUntil: new Date(),
      });

      const res = await outcome(
        service.changePassword(current, {
          currentPassword: 'wrong-pass1',
          newPassword: 'brandnew42',
        }),
      );

      expect(res).toEqual(
        expect.objectContaining({ status: 423, code: 'ACCOUNT_LOCKED' }),
      );
      expect(sessions.revokeAllForUser).toHaveBeenCalledWith(
        userId,
        expect.any(Date),
      );
    });

    it('refuses while the account is locked, without checking the password', async () => {
      usersService.findForPasswordChange.mockResolvedValue(
        account({ lockedUntil: new Date(Date.now() + 60_000) }),
      );

      const res = await outcome(
        service.changePassword(current, {
          currentPassword,
          newPassword: 'brandnew42',
        }),
      );

      expect(res.status).toBe(423);
      expect(usersService.recordFailedLogin).not.toHaveBeenCalled();
      expect(usersService.changePassword).not.toHaveBeenCalled();
    });

    it('rejects reusing the current password', async () => {
      const res = await outcome(
        service.changePassword(current, {
          currentPassword,
          newPassword: currentPassword,
        }),
      );

      expect(res).toEqual(
        expect.objectContaining({
          status: 400,
          details: { newPassword: [expect.any(String)] },
        }),
      );
      expect(usersService.changePassword).not.toHaveBeenCalled();
    });

    it.each([
      ['missing', null],
      ['suspended', { status: AccountStatus.SUSPENDED }],
    ])('ends the session when the account is %s', async (_l, overrides) => {
      usersService.findForPasswordChange.mockResolvedValue(
        overrides ? account(overrides) : null,
      );

      const res = await outcome(
        service.changePassword(current, {
          currentPassword,
          newPassword: 'brandnew42',
        }),
      );

      expect(res).toEqual(
        expect.objectContaining({ status: 401, code: 'SESSION_EXPIRED' }),
      );
    });

    it('ends the session when a concurrent change won', async () => {
      usersService.changePassword.mockResolvedValue(false);

      const res = await outcome(
        service.changePassword(current, {
          currentPassword,
          newPassword: 'brandnew42',
        }),
      );

      expect(res.status).toBe(401);
      expect(sessions.rebindAfterPasswordChange).not.toHaveBeenCalled();
    });
  });

  describe('adminSuspend / adminReactivate (ACC-16, ACC-15)', () => {
    const userId = new Types.ObjectId();
    const changed = {
      outcome: 'CHANGED',
      userId,
      role: Role.AIRLINE_MODERATOR,
    };

    it('suspends and logs the user out everywhere', async () => {
      usersService.suspendAccount.mockResolvedValue(changed);

      await expect(service.adminSuspend(userId.toString())).resolves.toEqual({
        userId,
        targetRole: Role.AIRLINE_MODERATOR,
      });
      expect(usersService.suspendAccount).toHaveBeenCalledWith(
        userId.toString(),
        undefined,
      );
      expect(sessions.revokeAllForUser).toHaveBeenCalledWith(
        userId,
        expect.any(Date),
        undefined,
      );
    });

    it("runs the change and the logout inside the caller's transaction (GEN-07)", async () => {
      usersService.suspendAccount.mockResolvedValue(changed);
      const session = { id: 'txn' } as never;

      await service.adminSuspend(userId.toString(), session);

      expect(usersService.suspendAccount).toHaveBeenCalledWith(
        userId.toString(),
        session,
      );
      expect(sessions.revokeAllForUser).toHaveBeenCalledWith(
        userId,
        expect.any(Date),
        session,
      );
    });

    it('reactivates without creating or revoking sessions', async () => {
      usersService.reactivateAccount.mockResolvedValue(changed);

      await expect(service.adminReactivate(userId.toString())).resolves.toEqual(
        {
          userId,
          targetRole: Role.AIRLINE_MODERATOR,
        },
      );
      expect(sessions.revokeAllForUser).not.toHaveBeenCalled();
      expect(sessions.create).not.toHaveBeenCalled();
    });

    it.each([
      [
        'adminSuspend',
        'suspendAccount',
        'NOT_FOUND',
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
      ],
      [
        'adminSuspend',
        'suspendAccount',
        'FORBIDDEN_TARGET',
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
      ],
      [
        'adminSuspend',
        'suspendAccount',
        'INVALID_STATE',
        HttpStatus.CONFLICT,
        'INVALID_STATE_TRANSITION',
      ],
      [
        'adminReactivate',
        'reactivateAccount',
        'NOT_FOUND',
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
      ],
      [
        'adminReactivate',
        'reactivateAccount',
        'FORBIDDEN_TARGET',
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
      ],
      [
        'adminReactivate',
        'reactivateAccount',
        'INVALID_STATE',
        HttpStatus.CONFLICT,
        'INVALID_STATE_TRANSITION',
      ],
    ] as const)(
      '%s maps %s/%s to %s %s without touching sessions',
      async (method, usersMethod, outcome, status, code) => {
        usersService[usersMethod].mockResolvedValue({ outcome });

        const error = await service[method]('x').catch((e) => e);

        expect(error.getStatus()).toBe(status);
        expect(error.getResponse()).toEqual(
          expect.objectContaining({ statusCode: status, code }),
        );
        expect(sessions.revokeAllForUser).not.toHaveBeenCalled();
      },
    );
  });

  // ACC-12: "deactivate their own account after confirmation. Deactivation is blocked while the
  // user has upcoming Confirmed bookings."
  describe('deactivateOwnAccount (ACC-12)', () => {
    const userId = new Types.ObjectId();
    const current = {
      id: userId.toString(),
      role: Role.TRAVELER,
      sessionId: 'sid-1',
    };
    const password = 'secret123';
    let passwordHash: string;
    const now = new Date('2026-11-18T10:00:00Z');

    beforeAll(async () => {
      passwordHash = await hash(password, 4);
    });

    const account = (overrides: Record<string, unknown> = {}) => ({
      _id: userId,
      name: 'Jane',
      email: 'jane@example.com',
      role: Role.TRAVELER,
      status: AccountStatus.ACTIVE,
      tokenVersion: 5,
      mustChangePassword: false,
      lockedUntil: null,
      passwordHash,
      ...overrides,
    });
    const handler = (upcoming: number, expired: string[] = []) => ({
      countUpcomingConfirmed: jest.fn().mockResolvedValue(upcoming),
      expirePending: jest.fn().mockResolvedValue(expired),
      afterExpired: jest.fn().mockResolvedValue(undefined),
    });
    const outcome = (promise: Promise<unknown>) =>
      promise.then(
        () => ({ status: 204 }),
        (e: {
          getStatus: () => number;
          getResponse: () => { code?: string; details?: object };
        }) => ({
          status: e.getStatus(),
          code: e.getResponse().code,
          details: e.getResponse().details,
        }),
      );

    beforeEach(() => {
      connection.startSession.mockResolvedValue(txSession);
      txSession.inTransaction.mockReturnValue(true);
      usersService.findForPasswordChange.mockResolvedValue(account());
      usersService.deactivateOwnAccount.mockResolvedValue(true);
    });

    it('expires pending bookings, deactivates in one transaction, then cancels their payments and ends every session', async () => {
      const flights = handler(0, ['f1']);
      const hotels = handler(0, ['h1', 'h2']);
      usersService.getDeactivationHandlers.mockReturnValue([
        ['flightBookings', flights],
        ['hotelReservations', hotels],
      ]);

      await service.deactivateOwnAccount(current, password, now);

      // All inside the one transaction, with its session.
      expect(flights.countUpcomingConfirmed).toHaveBeenCalledWith(
        userId,
        now,
        txSession,
      );
      expect(hotels.expirePending).toHaveBeenCalledWith(userId, now, txSession);
      expect(usersService.deactivateOwnAccount).toHaveBeenCalledWith(
        userId,
        now,
        txSession,
      );
      expect(txSession.commitTransaction).toHaveBeenCalled();
      // After the commit.
      expect(flights.afterExpired).toHaveBeenCalledWith(['f1']);
      expect(hotels.afterExpired).toHaveBeenCalledWith(['h1', 'h2']);
      expect(sessions.revokeAllForUser).toHaveBeenCalledWith(userId, now);
    });

    it('is blocked by upcoming Confirmed bookings (409 with counts) and changes nothing', async () => {
      const flights = handler(2);
      const hotels = handler(0);
      usersService.getDeactivationHandlers.mockReturnValue([
        ['flightBookings', flights],
        ['hotelReservations', hotels],
      ]);

      expect(
        await outcome(service.deactivateOwnAccount(current, password, now)),
      ).toEqual({
        status: HttpStatus.CONFLICT,
        code: 'ACCOUNT_HAS_UPCOMING_BOOKINGS',
        details: { flightBookings: 2, hotelReservations: 0 },
      });
      expect(flights.expirePending).not.toHaveBeenCalled();
      expect(hotels.expirePending).not.toHaveBeenCalled();
      expect(usersService.deactivateOwnAccount).not.toHaveBeenCalled();
      expect(sessions.revokeAllForUser).not.toHaveBeenCalled();
    });

    it('needs the current password: a wrong one is a 400 on password and counts toward the lockout', async () => {
      usersService.getDeactivationHandlers.mockReturnValue([]);
      usersService.recordFailedLogin.mockResolvedValue({ locked: false });

      expect(
        await outcome(service.deactivateOwnAccount(current, 'wrong', now)),
      ).toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        details: { password: ['Current password is incorrect'] },
      });
      expect(usersService.recordFailedLogin).toHaveBeenCalled();
      expect(connection.startSession).not.toHaveBeenCalled();
      expect(usersService.deactivateOwnAccount).not.toHaveBeenCalled();
    });

    it('locks the account after too many wrong passwords and ends every session', async () => {
      const lockedUntil = new Date('2026-11-18T10:15:00Z');
      usersService.recordFailedLogin.mockResolvedValue({
        locked: true,
        lockedUntil,
      });

      expect(
        await outcome(service.deactivateOwnAccount(current, 'wrong', now)),
      ).toMatchObject({ status: HttpStatus.LOCKED, code: 'ACCOUNT_LOCKED' });
      expect(sessions.revokeAllForUser).toHaveBeenCalledWith(userId, now);
      expect(usersService.deactivateOwnAccount).not.toHaveBeenCalled();
    });

    it('refuses an admin (403) before checking the password', async () => {
      expect(
        await outcome(
          service.deactivateOwnAccount(
            { ...current, role: Role.ADMIN },
            password,
            now,
          ),
        ),
      ).toMatchObject({ status: HttpStatus.FORBIDDEN, code: 'FORBIDDEN' });
      expect(usersService.findForPasswordChange).not.toHaveBeenCalled();
    });

    it('is a 401 when another request deactivated, suspended or reset the account first', async () => {
      usersService.getDeactivationHandlers.mockReturnValue([]);
      usersService.deactivateOwnAccount.mockResolvedValue(false);

      expect(
        await outcome(service.deactivateOwnAccount(current, password, now)),
      ).toMatchObject({ status: HttpStatus.UNAUTHORIZED });
      expect(sessions.revokeAllForUser).not.toHaveBeenCalled();
    });

    it('keeps the deactivation when cancelling the payments fails', async () => {
      const hotels = handler(0, ['h1']);
      hotels.afterExpired.mockRejectedValue(new Error('Stripe down'));
      usersService.getDeactivationHandlers.mockReturnValue([
        ['hotelReservations', hotels],
      ]);

      await expect(
        service.deactivateOwnAccount(current, password, now),
      ).resolves.toBeUndefined();
      expect(sessions.revokeAllForUser).toHaveBeenCalledWith(userId, now);
    });
  });
});
