import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import {
  ACCESS_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
} from '../../config/business.constants';
import { AuthService } from '../auth/auth.service';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

describe('UsersController', () => {
  let controller: UsersController;
  const usersService = { updateProfile: jest.fn(), findProfile: jest.fn() };
  const referenceDataService = { isSupportedCurrency: jest.fn() };
  const authService = { deactivateOwnAccount: jest.fn() };
  const currentUser: AuthenticatedUser = {
    id: '507f1f77bcf86cd799439011',
    role: Role.TRAVELER,
    sessionId: 'session-id',
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    referenceDataService.isSupportedCurrency.mockResolvedValue(true);
    const builder = Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        { provide: UsersService, useValue: usersService },
        { provide: ReferenceDataService, useValue: referenceDataService },
        { provide: AuthService, useValue: authService },
      ],
    });
    builder
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true });
    const module: TestingModule = await builder.compile();

    controller = module.get<UsersController>(UsersController);
  });

  describe('getMe (ACC-11, ACC-09)', () => {
    it("returns the session user's own profile, for any signed-in role", async () => {
      const profile = {
        id: currentUser.id,
        name: 'Jane Traveler',
        email: 'jane@example.com',
        role: Role.TRAVELER,
        phone: null,
        displayCurrency: 'EGP',
      };
      usersService.findProfile.mockResolvedValue(profile);

      await expect(controller.getMe(currentUser)).resolves.toEqual(profile);
      expect(usersService.findProfile).toHaveBeenCalledWith(currentUser.id);
      const handler = Object.getOwnPropertyDescriptor(
        UsersController.prototype,
        'getMe',
      )!.value as object;
      expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([
        JwtAuthGuard,
      ]);
      expect(Reflect.getMetadata(ROLES_KEY, handler)).toBeUndefined();
    });

    it('answers 401 when the account is gone or no longer active', async () => {
      usersService.findProfile.mockResolvedValue(null);

      await expect(controller.getMe(currentUser)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });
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

  it('rejects an unsupported display currency on its field and saves nothing (ACC-09)', async () => {
    referenceDataService.isSupportedCurrency.mockResolvedValue(false);

    const error = await controller
      .updateMe({ name: 'Jane', displayCurrency: 'ZZZ' }, currentUser)
      .catch((e) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getResponse()).toEqual(
      expect.objectContaining({
        code: 'VALIDATION_FAILED',
        details: { displayCurrency: [expect.any(String)] },
      }),
    );
    expect(referenceDataService.isSupportedCurrency).toHaveBeenCalledWith(
      'ZZZ',
    );
    expect(usersService.updateProfile).not.toHaveBeenCalled();
  });

  it('does not look up currencies when none is sent', async () => {
    usersService.updateProfile.mockResolvedValue({ id: currentUser.id });

    await controller.updateMe({ name: 'Jane' }, currentUser);

    expect(referenceDataService.isSupportedCurrency).not.toHaveBeenCalled();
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

  // ACC-12: "deactivate their own account after confirmation".
  describe('deactivateMe (ACC-12)', () => {
    const handler = Object.getOwnPropertyDescriptor(
      UsersController.prototype,
      'deactivateMe',
    )!.value as object;

    it('needs a session and the traveler or moderator role (no admin)', () => {
      expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([
        JwtAuthGuard,
        RolesGuard,
      ]);
      expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual([
        Role.TRAVELER,
        Role.AIRLINE_MODERATOR,
        Role.HOTEL_MODERATOR,
      ]);
    });

    it('deactivates with the password given, then clears the auth cookies', async () => {
      authService.deactivateOwnAccount.mockResolvedValue(undefined);
      const res = { clearCookie: jest.fn() };

      await controller.deactivateMe(
        { password: 'secret123' },
        currentUser,
        res as never,
      );

      expect(authService.deactivateOwnAccount).toHaveBeenCalledWith(
        currentUser,
        'secret123',
      );
      expect(res.clearCookie).toHaveBeenCalledWith(
        ACCESS_COOKIE_NAME,
        expect.any(Object),
      );
      expect(res.clearCookie).toHaveBeenCalledWith(
        REFRESH_COOKIE_NAME,
        expect.any(Object),
      );
    });

    it('keeps the cookies when the deactivation is refused', async () => {
      authService.deactivateOwnAccount.mockRejectedValue(
        new BadRequestException(),
      );
      const res = { clearCookie: jest.fn() };

      await expect(
        controller.deactivateMe({ password: 'x' }, currentUser, res as never),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(res.clearCookie).not.toHaveBeenCalled();
    });
  });
});
