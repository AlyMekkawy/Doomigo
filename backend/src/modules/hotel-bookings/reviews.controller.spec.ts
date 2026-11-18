import { BadRequestException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { HotelBookingsService } from './hotel-bookings.service';
import { ReviewsController } from './reviews.controller';

// HTL-23: "... and later edit or delete it".
describe('ReviewsController (HTL-23)', () => {
  let controller: ReviewsController;
  const hotelBookings = { updateReview: jest.fn(), deleteReview: jest.fn() };
  const handler = (name: keyof ReviewsController) =>
    Object.getOwnPropertyDescriptor(ReviewsController.prototype, name)!
      .value as object;
  const traveler = { id: 'user-1', role: Role.TRAVELER } as never;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ReviewsController],
      providers: [{ provide: HotelBookingsService, useValue: hotelBookings }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(ReviewsController);
  });

  it.each(['update', 'remove'] as const)(
    '%s needs a session and the traveler role',
    (name) => {
      expect(Reflect.getMetadata(GUARDS_METADATA, handler(name))).toEqual([
        JwtAuthGuard,
        RolesGuard,
      ]);
      expect(Reflect.getMetadata(ROLES_KEY, handler(name))).toEqual([
        Role.TRAVELER,
      ]);
    },
  );

  it("edits the signed-in user's review", async () => {
    hotelBookings.updateReview.mockResolvedValue({ id: 'v1', rating: 2 });

    await expect(
      controller.update('v1', { rating: 2 }, traveler),
    ).resolves.toEqual({ id: 'v1', rating: 2 });
    expect(hotelBookings.updateReview).toHaveBeenCalledWith('user-1', 'v1', {
      rating: 2,
    });
  });

  it('passes a null text through (removes the written review)', async () => {
    await controller.update('v1', { text: null }, traveler);

    expect(hotelBookings.updateReview).toHaveBeenCalledWith('user-1', 'v1', {
      text: null,
    });
  });

  it('rejects an edit with neither rating nor text', () => {
    expect(() => controller.update('v1', {}, traveler)).toThrow(
      BadRequestException,
    );
    expect(hotelBookings.updateReview).not.toHaveBeenCalled();
  });

  it("deletes the signed-in user's review", async () => {
    hotelBookings.deleteReview.mockResolvedValue(undefined);

    await expect(controller.remove('v1', traveler)).resolves.toBeUndefined();
    expect(hotelBookings.deleteReview).toHaveBeenCalledWith('user-1', 'v1');
  });
});
