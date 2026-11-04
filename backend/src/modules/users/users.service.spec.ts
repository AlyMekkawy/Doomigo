import { ConflictException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { Test, TestingModule } from '@nestjs/testing';

import { User } from './schemas/user.schema';
import { UsersService } from './users.service';

describe('UsersService', () => {
  let service: UsersService;
  const userModel = {
    create: jest.fn(),
    findOneAndUpdate: jest.fn(),
    findById: jest.fn(),
  };
  // Mimics a Mongoose query chain ending in exec().
  const query = (value: unknown) => {
    const chain = {
      select: () => chain,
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

  describe('recordFailedLogin', () => {
    const id = new Types.ObjectId();
    const now = new Date('2026-11-05T10:00:00Z');

    it('reports not locked while below the threshold', async () => {
      userModel.findOneAndUpdate.mockReturnValue(query({ lockedUntil: null }));

      await expect(service.recordFailedLogin(id, now)).resolves.toEqual({
        locked: false,
        lockedUntil: null,
      });
    });

    it('reports the lock this failure set', async () => {
      const lockedUntil = new Date(now.getTime() + 15 * 60_000);
      userModel.findOneAndUpdate.mockReturnValue(query({ lockedUntil }));

      await expect(service.recordFailedLogin(id, now)).resolves.toEqual({
        locked: true,
        lockedUntil,
      });
    });

    it('reports locked when a concurrent request already locked the account', async () => {
      const lockedUntil = new Date(now.getTime() + 60_000);
      userModel.findOneAndUpdate.mockReturnValue(query(null));
      userModel.findById.mockReturnValue(query({ lockedUntil }));

      await expect(service.recordFailedLogin(id, now)).resolves.toEqual({
        locked: true,
        lockedUntil,
      });
    });

    it('only counts attempts when no active lock exists, in one atomic update', async () => {
      userModel.findOneAndUpdate.mockReturnValue(query({ lockedUntil: null }));

      await service.recordFailedLogin(id, now);

      const [filter, update, options] = userModel.findOneAndUpdate.mock.calls[0];
      expect(filter).toEqual({
        _id: id,
        $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }],
      });
      expect(Array.isArray(update)).toBe(true);
      expect(options).toEqual(expect.objectContaining({ updatePipeline: true }));
    });
  });
});
