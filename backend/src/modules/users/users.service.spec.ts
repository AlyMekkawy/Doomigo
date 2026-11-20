import { ConflictException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { ClientSession, Types } from 'mongoose';

import { Role } from '../../common/enums/shared.enums';
import { AccountStatus, ProviderType } from './users.enums';
import { Test, TestingModule } from '@nestjs/testing';

import { User } from './schemas/user.schema';
import { UsersService } from './users.service';

describe('UsersService', () => {
  let service: UsersService;
  const userModel = {
    create: jest.fn(),
    findOneAndUpdate: jest.fn(),
    findOne: jest.fn(),
    findById: jest.fn(),
    updateOne: jest.fn(),
    find: jest.fn(),
    countDocuments: jest.fn(),
  };
  // Mimics a Mongoose query chain ending in exec().
  const query = (value: unknown) => {
    const chain = {
      select: () => chain,
      session: () => chain,
      lean: () => chain,
      exec: () => Promise.resolve(value),
    };
    return chain;
  };
  const input = {
    name: 'Jane',
    email: 'jane@example.com',
    passwordHash: 'hash',
    termsAcceptedAt: new Date('2026-11-04T10:00:00Z'),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getModelToken(User.name), useValue: userModel },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  it('creates a traveler with an active (unrevoked) terms consent and no role', async () => {
    userModel.create.mockResolvedValue({ _id: 'x' });

    await service.createTraveler(input);

    expect(userModel.create).toHaveBeenCalledWith({
      name: input.name,
      email: input.email,
      passwordHash: input.passwordHash,
      termsConsent: { acceptedAt: input.termsAcceptedAt, revokedAt: null },
      emailVerification: null,
    });
  });

  describe('forgotten-password reset link (ACC-07)', () => {
    const id = new Types.ObjectId();
    const record = {
      tokenHash: 'h',
      expiresAt: new Date('2030-01-01T00:30:00Z'),
      sentAt: new Date('2030-01-01T00:00:00Z'),
    };

    it('looks up only an active account, by normalised email', async () => {
      userModel.findOne.mockReturnValue(query(null));

      await expect(
        service.findForPasswordResetRequest('  Jane@Example.COM '),
      ).resolves.toBeNull();

      expect(userModel.findOne).toHaveBeenCalledWith({
        email: 'jane@example.com',
        status: AccountStatus.ACTIVE,
      });
    });

    it('overwrites any earlier link of an active account', async () => {
      userModel.updateOne.mockReturnValue(query({ matchedCount: 1 }));

      await expect(service.replacePasswordReset(id, record)).resolves.toBe(true);

      expect(userModel.updateOne).toHaveBeenCalledWith(
        { _id: id, status: AccountStatus.ACTIVE },
        { $set: { passwordReset: record } },
      );
    });

    it('consumes a live link in one update: new hash, lockout lifted, link cleared, tokenVersion bumped', async () => {
      const now = new Date('2030-01-01T00:10:00Z');
      userModel.findOneAndUpdate.mockReturnValue(query({ _id: id }));

      await expect(
        service.consumePasswordReset('h', 'new-hash', now),
      ).resolves.toBe(id);

      expect(userModel.findOneAndUpdate).toHaveBeenCalledWith(
        {
          'passwordReset.tokenHash': 'h',
          'passwordReset.expiresAt': { $gt: now },
          status: AccountStatus.ACTIVE,
        },
        {
          $set: {
            passwordHash: 'new-hash',
            passwordChangedAt: now,
            mustChangePassword: false,
            failedLoginAttempts: 0,
            lockedUntil: null,
            passwordReset: null,
          },
          $inc: { tokenVersion: 1 },
        },
        { projection: { _id: 1 } },
      );
    });

    it('reports a link that matched nothing', async () => {
      userModel.findOneAndUpdate.mockReturnValue(query(null));

      await expect(
        service.consumePasswordReset('h', 'new-hash', new Date()),
      ).resolves.toBeNull();
    });
  });

  describe('email verification (ACC-02)', () => {
    const id = new Types.ObjectId();
    const record = {
      tokenHash: 'h',
      expiresAt: new Date('2030-01-02T00:00:00Z'),
      sentAt: new Date('2030-01-01T00:00:00Z'),
    };

    it('stores the first link with the new account', async () => {
      userModel.create.mockResolvedValue({ _id: 'x' });

      await service.createTraveler({ ...input, emailVerification: record });

      expect(userModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ emailVerification: record }),
      );
    });

    it('verifies only an active, unverified account with a live matching link', async () => {
      const now = new Date('2030-01-01T12:00:00Z');
      userModel.updateOne.mockReturnValue(query({ matchedCount: 1 }));

      await expect(service.verifyEmail('h', now)).resolves.toBe(true);

      expect(userModel.updateOne).toHaveBeenCalledWith(
        {
          'emailVerification.tokenHash': 'h',
          'emailVerification.expiresAt': { $gt: now },
          emailVerifiedAt: null,
          status: AccountStatus.ACTIVE,
        },
        { $set: { emailVerifiedAt: now, emailVerification: null } },
      );
    });

    it('reports a link that matched nothing', async () => {
      userModel.updateOne.mockReturnValue(query({ matchedCount: 0 }));

      await expect(service.verifyEmail('h', new Date())).resolves.toBe(false);
    });

    it('replaces the link only after the cooldown, on an active unverified account', async () => {
      const resendAfter = new Date('2030-01-01T00:59:00Z');
      userModel.updateOne.mockReturnValue(query({ matchedCount: 1 }));

      await expect(
        service.replaceEmailVerification(id, record, resendAfter),
      ).resolves.toBe(true);

      expect(userModel.updateOne).toHaveBeenCalledWith(
        {
          _id: id,
          status: AccountStatus.ACTIVE,
          emailVerifiedAt: null,
          $or: [
            { emailVerification: null },
            { 'emailVerification.sentAt': { $lte: resendAfter } },
          ],
        },
        { $set: { emailVerification: record } },
      );
    });

    it('loads emailVerifiedAt for the auth guard', async () => {
      const select = jest.fn();
      const chain = query(null);
      userModel.findById.mockReturnValue({
        ...chain,
        select: (...args: unknown[]) => {
          select(...args);
          return chain;
        },
      });

      await service.findForAuth(id);

      expect(select).toHaveBeenCalledWith(
        expect.objectContaining({ emailVerifiedAt: 1 }),
      );
    });
  });

  it('maps a duplicate-key error to 409 EMAIL_TAKEN', async () => {
    userModel.create.mockRejectedValue(
      Object.assign(new Error('E11000'), { code: 11000 }),
    );

    const error = await service.createTraveler(input).catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toEqual(
      expect.objectContaining({
        code: 'EMAIL_TAKEN',
        details: { email: [expect.any(String)] },
      }),
    );
  });

  it('rethrows unrelated errors', async () => {
    const boom = new Error('boom');
    userModel.create.mockRejectedValue(boom);

    await expect(service.createTraveler(input)).rejects.toBe(boom);
  });

  describe('findProfile (GET /api/users/me, ACC-11 / ACC-09)', () => {
    it("returns the active account's profile, unset values as null", async () => {
      const id = new Types.ObjectId();
      userModel.findOne.mockReturnValue(
        query({
          _id: id,
          name: 'Jane',
          email: 'jane@example.com',
          role: Role.TRAVELER,
          preferences: { displayCurrency: 'EGP' },
        }),
      );

      await expect(service.findProfile(id.toString())).resolves.toEqual({
        id: id.toString(),
        name: 'Jane',
        email: 'jane@example.com',
        role: Role.TRAVELER,
        phone: null,
        displayCurrency: 'EGP',
      });
      expect(userModel.findOne).toHaveBeenCalledWith({
        _id: id.toString(),
        status: AccountStatus.ACTIVE,
      });
    });

    it('returns null for a malformed id or an account that is gone or not active', async () => {
      await expect(service.findProfile('nope')).resolves.toBeNull();
      expect(userModel.findOne).not.toHaveBeenCalled();

      userModel.findOne.mockReturnValue(query(null));
      await expect(
        service.findProfile(new Types.ObjectId().toString()),
      ).resolves.toBeNull();
    });
  });

  describe('findModeratorIdsByProvider (ACC-15)', () => {
    it("returns the provider's moderators that are not deactivated", async () => {
      const providerId = new Types.ObjectId();
      const ids = [new Types.ObjectId(), new Types.ObjectId()];
      userModel.find.mockReturnValue(query(ids.map((_id) => ({ _id }))));

      await expect(
        service.findModeratorIdsByProvider(
          ProviderType.HOTEL,
          providerId.toString(),
        ),
      ).resolves.toEqual(ids);
      expect(userModel.find).toHaveBeenCalledWith({
        'moderatorAssignment.providerType': ProviderType.HOTEL,
        'moderatorAssignment.providerId': providerId,
        status: { $ne: AccountStatus.DEACTIVATED },
      });
    });

    it('returns nothing for a malformed id, without querying', async () => {
      await expect(
        service.findModeratorIdsByProvider(ProviderType.AIRLINE, 'bad'),
      ).resolves.toEqual([]);
      expect(userModel.find).not.toHaveBeenCalled();
    });
  });

  describe('createModerator (ACC-13)', () => {
    const providerId = new Types.ObjectId().toString();
    const adminId = new Types.ObjectId().toString();
    const moderator = {
      name: 'Hana Hotel',
      email: 'hana@example.com',
      passwordHash: 'hashed-temp',
      role: Role.HOTEL_MODERATOR as const,
      providerType: ProviderType.HOTEL,
      providerId,
      assignedBy: adminId,
    };
    const session = {} as ClientSession;

    it('creates the account in the forced-password-change state, linked to its provider', async () => {
      const created = { _id: new Types.ObjectId() };
      userModel.create.mockResolvedValue([created]);

      await expect(service.createModerator(moderator, session)).resolves.toBe(
        created,
      );

      const [[doc], options] = userModel.create.mock.calls[0] as [
        [Record<string, unknown>],
        unknown,
      ];
      expect(options).toEqual({ session });
      expect(doc).toEqual({
        name: 'Hana Hotel',
        email: 'hana@example.com',
        passwordHash: 'hashed-temp',
        role: Role.HOTEL_MODERATOR,
        mustChangePassword: true,
        moderatorAssignment: {
          providerType: ProviderType.HOTEL,
          providerId: new Types.ObjectId(providerId),
          assignedAt: expect.any(Date),
          assignedBy: new Types.ObjectId(adminId),
        },
      });
    });

    it('maps a duplicate email to the same 409 as registration', async () => {
      const duplicate = Object.assign(new Error('E11000'), { code: 11000 });
      userModel.create.mockRejectedValue(duplicate);
      const fromModerator = (await service
        .createModerator(moderator)
        .catch((e: unknown) => e)) as ConflictException;
      const fromTraveler = (await service
        .createTraveler(input)
        .catch((e: unknown) => e)) as ConflictException;

      expect(fromModerator).toBeInstanceOf(ConflictException);
      expect(fromModerator.getResponse()).toEqual({
        statusCode: 409,
        code: 'EMAIL_TAKEN',
        message: 'Email is already registered',
        details: { email: ['Email is already registered'] },
      });
      expect(fromModerator.getResponse()).toEqual(fromTraveler.getResponse());
    });

    it('rethrows unrelated errors', async () => {
      const boom = new Error('boom');
      userModel.create.mockRejectedValue(boom);

      await expect(service.createModerator(moderator)).rejects.toBe(boom);
    });
  });

  describe('login attempts (ACC-05)', () => {
    const id = new Types.ObjectId();
    const now = new Date('2026-11-05T10:00:00Z');
    const notLocked = {
      $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }],
    };
    const fifteenMinutes = new Date(now.getTime() + 15 * 60_000);

    describe('reserveLoginAttempt', () => {
      it('counts the attempt atomically, only while unlocked and below the limit', async () => {
        userModel.findOneAndUpdate.mockReturnValue(
          query({ failedLoginAttempts: 3 }),
        );

        await expect(service.reserveLoginAttempt(id, now)).resolves.toEqual({
          reserved: true,
          attempt: 3,
        });
        const [filter, update, options] =
          userModel.findOneAndUpdate.mock.calls[0];
        expect(filter).toEqual({
          _id: id,
          ...notLocked,
          failedLoginAttempts: { $not: { $gte: 5 } },
        });
        expect(Array.isArray(update)).toBe(true);
        expect(options).toEqual(
          expect.objectContaining({ updatePipeline: true }),
        );
      });

      it('locks the account when every attempt is taken by checks still running', async () => {
        userModel.findOneAndUpdate.mockReturnValue(query(null));
        userModel.updateOne.mockReturnValue(query({ matchedCount: 1 }));
        userModel.findById.mockReturnValue(
          query({ lockedUntil: fifteenMinutes }),
        );

        await expect(service.reserveLoginAttempt(id, now)).resolves.toEqual({
          reserved: false,
          lockedUntil: fifteenMinutes,
        });
        expect(userModel.updateOne).toHaveBeenCalledWith(
          { _id: id, ...notLocked },
          { $set: { lockedUntil: fifteenMinutes, failedLoginAttempts: 0 } },
        );
      });

      it('keeps an existing lock and reports its end', async () => {
        const existing = new Date(now.getTime() + 60_000);
        userModel.findOneAndUpdate.mockReturnValue(query(null));
        userModel.updateOne.mockReturnValue(query({ matchedCount: 0 }));
        userModel.findById.mockReturnValue(query({ lockedUntil: existing }));

        await expect(service.reserveLoginAttempt(id, now)).resolves.toEqual({
          reserved: false,
          lockedUntil: existing,
        });
      });
    });

    describe('recordFailedLogin', () => {
      it('does not lock below the limit (the attempt is already counted)', async () => {
        await expect(service.recordFailedLogin(id, 4, now)).resolves.toEqual({
          locked: false,
          lockedUntil: null,
        });
        expect(userModel.updateOne).not.toHaveBeenCalled();
      });

      it('locks for 15 minutes on the failure that used the last attempt', async () => {
        userModel.updateOne.mockReturnValue(query({ matchedCount: 1 }));
        userModel.findById.mockReturnValue(
          query({ lockedUntil: fifteenMinutes }),
        );

        await expect(service.recordFailedLogin(id, 5, now)).resolves.toEqual({
          locked: true,
          lockedUntil: fifteenMinutes,
        });
      });
    });

    describe('recordSuccessfulLogin', () => {
      it('resets the counter and marks the login, only while unlocked', async () => {
        userModel.updateOne.mockReturnValue(query({ matchedCount: 1 }));

        await expect(service.recordSuccessfulLogin(id, now)).resolves.toBe(
          true,
        );
        expect(userModel.updateOne).toHaveBeenCalledWith(
          { _id: id, ...notLocked },
          {
            $set: {
              failedLoginAttempts: 0,
              lockedUntil: null,
              lastLoginAt: now,
            },
          },
        );
      });

      it('leaves lastLoginAt alone when no session is started', async () => {
        userModel.updateOne.mockReturnValue(query({ matchedCount: 1 }));

        await service.recordSuccessfulLogin(id, now, { markLogin: false });

        expect(userModel.updateOne).toHaveBeenCalledWith(
          { _id: id, ...notLocked },
          { $set: { failedLoginAttempts: 0, lockedUntil: null } },
        );
      });

      it('returns false when a parallel attempt locked the account meanwhile', async () => {
        userModel.updateOne.mockReturnValue(query({ matchedCount: 0 }));

        await expect(service.recordSuccessfulLogin(id, now)).resolves.toBe(
          false,
        );
      });
    });
  });

  describe('adminResetPassword (ACC-07a)', () => {
    const id = new Types.ObjectId();

    it('resets a traveler or moderator atomically', async () => {
      userModel.findById.mockReturnValue(
        query({
          _id: id,
          role: Role.AIRLINE_MODERATOR,
          status: AccountStatus.ACTIVE,
        }),
      );
      userModel.updateOne.mockReturnValue(query({ matchedCount: 1 }));

      await expect(
        service.adminResetPassword(id.toString(), 'new-hash'),
      ).resolves.toEqual({
        outcome: 'RESET',
        userId: id,
        role: Role.AIRLINE_MODERATOR,
      });

      const [filter, update] = userModel.updateOne.mock.calls[0];
      expect(filter).toEqual({
        _id: id,
        role: {
          $in: [Role.TRAVELER, Role.AIRLINE_MODERATOR, Role.HOTEL_MODERATOR],
        },
        status: { $ne: AccountStatus.DEACTIVATED },
      });
      expect(update).toEqual({
        $set: {
          passwordHash: 'new-hash',
          mustChangePassword: true,
          failedLoginAttempts: 0,
          lockedUntil: null,
          passwordReset: null,
        },
        $inc: { tokenVersion: 1 },
      });
    });

    it('never resets an admin', async () => {
      userModel.findById.mockReturnValue(
        query({ _id: id, role: Role.ADMIN, status: AccountStatus.ACTIVE }),
      );

      await expect(
        service.adminResetPassword(id.toString(), 'h'),
      ).resolves.toEqual({
        outcome: 'FORBIDDEN_TARGET',
      });
      expect(userModel.updateOne).not.toHaveBeenCalled();
    });

    it.each([
      ['malformed', 'nope', undefined],
      ['unknown', new Types.ObjectId().toString(), null],
      [
        'deactivated',
        new Types.ObjectId().toString(),
        { role: Role.TRAVELER, status: AccountStatus.DEACTIVATED },
      ],
    ])('reports NOT_FOUND for a %s id', async (_l, targetId, found) => {
      if (found !== undefined) userModel.findById.mockReturnValue(query(found));

      await expect(service.adminResetPassword(targetId, 'h')).resolves.toEqual({
        outcome: 'NOT_FOUND',
      });
      expect(userModel.updateOne).not.toHaveBeenCalled();
    });
  });

  describe('completePasswordChange (ACC-07a)', () => {
    it('only matches the pending reset for the token version, and bumps it', async () => {
      const id = new Types.ObjectId().toString();
      const now = new Date();
      userModel.updateOne.mockReturnValue(query({ matchedCount: 1 }));

      await expect(
        service.completePasswordChange(id, 3, 'new-hash', now),
      ).resolves.toBe(true);

      expect(userModel.updateOne).toHaveBeenCalledWith(
        {
          _id: id,
          tokenVersion: 3,
          mustChangePassword: true,
          status: AccountStatus.ACTIVE,
        },
        {
          $set: {
            passwordHash: 'new-hash',
            mustChangePassword: false,
            passwordChangedAt: now,
            passwordReset: null,
          },
          $inc: { tokenVersion: 1 },
        },
      );
    });

    it('reports false when the token was already used or superseded', async () => {
      userModel.updateOne.mockReturnValue(query({ matchedCount: 0 }));
      await expect(
        service.completePasswordChange(
          new Types.ObjectId().toString(),
          3,
          'h',
          new Date(),
        ),
      ).resolves.toBe(false);
    });
  });

  describe('changePassword (ACC-08)', () => {
    it('is conditional on the token version and resets the failure counter', async () => {
      const id = new Types.ObjectId().toString();
      const now = new Date();
      userModel.updateOne.mockReturnValue(query({ matchedCount: 1 }));

      await expect(
        service.changePassword(id, 2, 'new-hash', now),
      ).resolves.toBe(true);

      expect(userModel.updateOne).toHaveBeenCalledWith(
        { _id: id, tokenVersion: 2, status: AccountStatus.ACTIVE },
        {
          $set: {
            passwordHash: 'new-hash',
            passwordChangedAt: now,
            failedLoginAttempts: 0,
            passwordReset: null,
          },
          $inc: { tokenVersion: 1 },
        },
      );
    });

    it('reports false when the account moved on concurrently', async () => {
      userModel.updateOne.mockReturnValue(query({ matchedCount: 0 }));
      await expect(
        service.changePassword(
          new Types.ObjectId().toString(),
          2,
          'h',
          new Date(),
        ),
      ).resolves.toBe(false);
    });
  });

  describe('updateProfile (ACC-09)', () => {
    const id = new Types.ObjectId().toString();
    const updated = {
      _id: new Types.ObjectId(id),
      name: 'Jane Traveler',
      email: 'jane@example.com',
      role: Role.TRAVELER,
      profile: { phone: '+201001234567' },
      preferences: { displayCurrency: 'EGP' },
    };

    it('atomically updates only supplied fields and maps the resulting profile', async () => {
      userModel.findOneAndUpdate.mockReturnValue(query(updated));

      await expect(
        service.updateProfile(id, {
          name: 'Jane Traveler',
          displayCurrency: 'EGP',
        }),
      ).resolves.toEqual({
        id,
        name: updated.name,
        email: updated.email,
        role: updated.role,
        phone: updated.profile.phone,
        displayCurrency: updated.preferences.displayCurrency,
      });

      expect(userModel.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: id, status: AccountStatus.ACTIVE },
        {
          $set: {
            name: 'Jane Traveler',
            'preferences.displayCurrency': 'EGP',
          },
        },
        { returnDocument: 'after', runValidators: true },
      );
    });

    it('maps unset optional profile values to null', async () => {
      userModel.findOneAndUpdate.mockReturnValue(
        query({ ...updated, profile: {}, preferences: {} }),
      );

      await expect(
        service.updateProfile(id, { name: 'Jane' }),
      ).resolves.toEqual(
        expect.objectContaining({ phone: null, displayCurrency: null }),
      );
    });

    it('returns null when no active user matches', async () => {
      userModel.findOneAndUpdate.mockReturnValue(query(null));

      await expect(
        service.updateProfile(id, { phone: '+201001234567' }),
      ).resolves.toBeNull();
    });
  });

  describe('listAccounts (ACC-14)', () => {
    // Records the chained calls of a find() query.
    const findQuery = (rows: unknown[]) => {
      const calls: Record<string, unknown> = {};
      const chain = {
        sort: (v: unknown) => ((calls.sort = v), chain),
        skip: (v: unknown) => ((calls.skip = v), chain),
        limit: (v: unknown) => ((calls.limit = v), chain),
        select: (v: unknown) => ((calls.select = v), chain),
        lean: () => chain,
        exec: () => Promise.resolve(rows),
      };
      return { chain, calls };
    };
    const arrange = (rows: unknown[] = [], total = rows.length) => {
      const { chain, calls } = findQuery(rows);
      userModel.find.mockReturnValue(chain);
      userModel.countDocuments.mockReturnValue(query(total));
      return calls;
    };

    it('lists every account newest first with no filter and maps the row fields', async () => {
      const id = new Types.ObjectId();
      const createdAt = new Date('2026-11-01T09:00:00Z');
      const calls = arrange(
        [
          {
            _id: id,
            name: 'Jane',
            email: 'jane@example.com',
            role: Role.TRAVELER,
            status: AccountStatus.SUSPENDED,
            createdAt,
          },
        ],
        41,
      );

      const result = await service.listAccounts({ page: 3, limit: 20 });

      expect(userModel.find).toHaveBeenCalledWith({});
      expect(userModel.countDocuments).toHaveBeenCalledWith({});
      expect(calls).toEqual({
        sort: { createdAt: -1, _id: -1 },
        skip: 40,
        limit: 20,
        select: { name: 1, email: 1, role: 1, status: 1, createdAt: 1 },
      });
      expect(result).toEqual({
        items: [
          {
            id: id.toString(),
            name: 'Jane',
            email: 'jane@example.com',
            role: Role.TRAVELER,
            status: AccountStatus.SUSPENDED,
            registeredAt: createdAt,
          },
        ],
        page: 3,
        limit: 20,
        total: 41,
      });
    });

    it('combines role, status and a case-insensitive name-or-email search', async () => {
      arrange();

      await service.listAccounts({
        page: 1,
        limit: 10,
        search: 'Jane',
        role: Role.HOTEL_MODERATOR,
        status: AccountStatus.ACTIVE,
      });

      const filter = userModel.find.mock.calls[0][0];
      expect(filter).toEqual({
        role: Role.HOTEL_MODERATOR,
        status: AccountStatus.ACTIVE,
        $or: [{ name: /Jane/i }, { email: /Jane/i }],
      });
      expect(userModel.countDocuments).toHaveBeenCalledWith(filter);
    });

    it('treats regex metacharacters in the search literally', async () => {
      arrange();

      await service.listAccounts({ page: 1, limit: 20, search: 'a.b+(c)*' });

      const pattern = userModel.find.mock.calls[0][0].$or[0].name as RegExp;
      expect(pattern.test('xa.b+(c)*y')).toBe(true);
      expect(pattern.test('aXbbc')).toBe(false);
    });
  });

  describe('findSummariesByIds (ACC-17)', () => {
    it('looks up each valid id once, any status, and maps id to name and email', async () => {
      const id = new Types.ObjectId();
      userModel.find.mockReturnValue(
        query([{ _id: id, name: 'Gone User', email: 'gone@example.com' }]),
      );

      const users = await service.findSummariesByIds([
        id.toString(),
        id.toString(),
        'bad',
      ]);

      expect(userModel.find).toHaveBeenCalledWith({
        _id: { $in: [id.toString()] },
      });
      expect(users).toEqual(
        new Map([
          [id.toString(), { name: 'Gone User', email: 'gone@example.com' }],
        ]),
      );
    });

    it('skips the query when there is no valid id', async () => {
      await expect(service.findSummariesByIds([])).resolves.toEqual(new Map());
      expect(userModel.find).not.toHaveBeenCalled();
    });
  });

  describe('findAssignedProviderId', () => {
    const userId = new Types.ObjectId().toString();
    const providerId = new Types.ObjectId();

    it('returns the provider id when the assignment matches the type', async () => {
      userModel.findById.mockReturnValue(
        query({
          moderatorAssignment: { providerType: ProviderType.HOTEL, providerId },
        }),
      );

      await expect(
        service.findAssignedProviderId(userId, ProviderType.HOTEL),
      ).resolves.toBe(providerId.toString());
    });

    it('returns null when the assignment is for another provider type', async () => {
      userModel.findById.mockReturnValue(
        query({
          moderatorAssignment: {
            providerType: ProviderType.AIRLINE,
            providerId,
          },
        }),
      );

      await expect(
        service.findAssignedProviderId(userId, ProviderType.HOTEL),
      ).resolves.toBeNull();
    });

    it.each([
      ['no assignment', { moderatorAssignment: null }],
      ['no user', null],
    ])('returns null with %s', async (_label, user) => {
      userModel.findById.mockReturnValue(query(user));

      await expect(
        service.findAssignedProviderId(userId, ProviderType.HOTEL),
      ).resolves.toBeNull();
    });

    it('returns null for a malformed user id without querying', async () => {
      await expect(
        service.findAssignedProviderId('bad', ProviderType.HOTEL),
      ).resolves.toBeNull();
      expect(userModel.findById).not.toHaveBeenCalled();
    });
  });

  describe('suspendAccount / reactivateAccount (ACC-16, ACC-15)', () => {
    const id = new Types.ObjectId();
    const suspendable = [
      Role.TRAVELER,
      Role.AIRLINE_MODERATOR,
      Role.HOTEL_MODERATOR,
    ];

    it.each(suspendable)(
      'suspends an active %s and increments tokenVersion',
      async (role) => {
        userModel.findById.mockReturnValue(
          query({ _id: id, role, status: AccountStatus.ACTIVE }),
        );
        userModel.updateOne.mockReturnValue(query({ matchedCount: 1 }));

        await expect(service.suspendAccount(id.toString())).resolves.toEqual({
          outcome: 'CHANGED',
          userId: id,
          role,
        });
        expect(userModel.updateOne).toHaveBeenCalledWith(
          { _id: id, role: { $in: suspendable }, status: AccountStatus.ACTIVE },
          {
            $set: { status: AccountStatus.SUSPENDED },
            $inc: { tokenVersion: 1 },
          },
          { session: undefined },
        );
      },
    );

    it('reactivates a suspended account without touching tokenVersion', async () => {
      userModel.findById.mockReturnValue(
        query({
          _id: id,
          role: Role.TRAVELER,
          status: AccountStatus.SUSPENDED,
        }),
      );
      userModel.updateOne.mockReturnValue(query({ matchedCount: 1 }));

      await expect(service.reactivateAccount(id.toString())).resolves.toEqual({
        outcome: 'CHANGED',
        userId: id,
        role: Role.TRAVELER,
      });
      expect(userModel.updateOne).toHaveBeenCalledWith(
        {
          _id: id,
          role: { $in: suspendable },
          status: AccountStatus.SUSPENDED,
        },
        { $set: { status: AccountStatus.ACTIVE } },
        { session: undefined },
      );
    });

    it("runs the read and the update inside the caller's transaction (GEN-07)", async () => {
      const session = { id: 'txn' };
      const sessionCalls: unknown[] = [];
      userModel.findById.mockReturnValue({
        select: function () {
          return this;
        },
        session: function (s: unknown) {
          sessionCalls.push(s);
          return this;
        },
        lean: function () {
          return this;
        },
        exec: () =>
          Promise.resolve({
            _id: id,
            role: Role.TRAVELER,
            status: AccountStatus.ACTIVE,
          }),
      });
      userModel.updateOne.mockReturnValue(query({ matchedCount: 1 }));

      await service.suspendAccount(id.toString(), session as never);

      expect(sessionCalls).toEqual([session]);
      expect(userModel.updateOne).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        { session },
      );
    });

    it.each([
      ['suspend', 'suspendAccount', AccountStatus.SUSPENDED],
      ['reactivate', 'reactivateAccount', AccountStatus.ACTIVE],
    ] as const)(
      'reports INVALID_STATE when asked to %s an account already in that state',
      async (_l, method, status) => {
        userModel.findById.mockReturnValue(
          query({ _id: id, role: Role.TRAVELER, status }),
        );

        await expect(service[method](id.toString())).resolves.toEqual({
          outcome: 'INVALID_STATE',
        });
        expect(userModel.updateOne).not.toHaveBeenCalled();
      },
    );

    it.each(['suspendAccount', 'reactivateAccount'] as const)(
      '%s never changes an admin',
      async (method) => {
        userModel.findById.mockReturnValue(
          query({ _id: id, role: Role.ADMIN, status: AccountStatus.ACTIVE }),
        );

        await expect(service[method](id.toString())).resolves.toEqual({
          outcome: 'FORBIDDEN_TARGET',
        });
        expect(userModel.updateOne).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['malformed', 'nope', undefined],
      ['unknown', new Types.ObjectId().toString(), null],
      [
        'deactivated',
        new Types.ObjectId().toString(),
        { role: Role.TRAVELER, status: AccountStatus.DEACTIVATED },
      ],
    ])('reports NOT_FOUND for a %s id', async (_l, targetId, found) => {
      if (found !== undefined) userModel.findById.mockReturnValue(query(found));

      await expect(service.suspendAccount(targetId)).resolves.toEqual({
        outcome: 'NOT_FOUND',
      });
      await expect(service.reactivateAccount(targetId)).resolves.toEqual({
        outcome: 'NOT_FOUND',
      });
      expect(userModel.updateOne).not.toHaveBeenCalled();
    });

    it('reports INVALID_STATE when a concurrent request changed the status first', async () => {
      userModel.findById.mockReturnValue(
        query({ _id: id, role: Role.TRAVELER, status: AccountStatus.ACTIVE }),
      );
      userModel.updateOne.mockReturnValue(query({ matchedCount: 0 }));

      await expect(service.suspendAccount(id.toString())).resolves.toEqual({
        outcome: 'INVALID_STATE',
      });
    });
  });
});
