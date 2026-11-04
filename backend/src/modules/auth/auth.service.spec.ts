import { ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { compare } from 'bcryptjs';
import { Types } from 'mongoose';

import { Role } from '../../common/enums/shared.enums';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';

describe('AuthService', () => {
  let service: AuthService;
  const usersService = { createTraveler: jest.fn() };

  const dto: RegisterDto = {
    name: 'Jane Traveler',
    email: 'jane@example.com',
    password: 'secret123',
    acceptedTerms: true,
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [AuthService, { provide: UsersService, useValue: usersService }],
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
});
