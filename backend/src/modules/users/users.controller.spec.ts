import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

describe('UsersController', () => {
  let controller: UsersController;
  const usersService = { updateProfile: jest.fn() };
  const currentUser: AuthenticatedUser = {
    id: '507f1f77bcf86cd799439011',
    role: Role.TRAVELER,
    sessionId: 'session-id',
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    const builder = Test.createTestingModule({
      controllers: [UsersController],
      providers: [{ provide: UsersService, useValue: usersService }],
    });
    builder
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true });
    const module: TestingModule = await builder.compile();

    controller = module.get<UsersController>(UsersController);
  });

  it('updates and returns the current user profile', async () => {
    const updated = {
      id: currentUser.id,
      name: 'Jane Traveler',
      email: 'jane@example.com',
      role: Role.TRAVELER,
      phone: '+201001234567',
      displayCurrency: 'EGP',
    };
    usersService.updateProfile.mockResolvedValue(updated);

    await expect(
      controller.updateMe(
        { name: 'Jane Traveler', displayCurrency: 'EGP' },
        currentUser,
      ),
    ).resolves.toEqual(updated);
    expect(usersService.updateProfile).toHaveBeenCalledWith(currentUser.id, {
      name: 'Jane Traveler',
      displayCurrency: 'EGP',
    });
  });

  it('rejects a request with no editable fields before calling the service', async () => {
    const error = await controller.updateMe({}, currentUser).catch((e) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getResponse()).toEqual(
      expect.objectContaining({
        code: 'VALIDATION_FAILED',
        details: { body: [expect.any(String)] },
      }),
    );
    expect(usersService.updateProfile).not.toHaveBeenCalled();
  });

  it('returns UNAUTHENTICATED if the account disappears during the update', async () => {
    usersService.updateProfile.mockResolvedValue(null);

    const error = await controller
      .updateMe({ phone: '+201001234567' }, currentUser)
      .catch((e) => e);

    expect(error).toBeInstanceOf(UnauthorizedException);
    expect(error.getResponse()).toEqual(
      expect.objectContaining({ code: 'UNAUTHENTICATED' }),
    );
  });
});
