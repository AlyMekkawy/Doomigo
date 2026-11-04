import { ConflictException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';

import { User } from './schemas/user.schema';
import { UsersService } from './users.service';

describe('UsersService', () => {
  let service: UsersService;
  const userModel = { create: jest.fn() };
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
});
