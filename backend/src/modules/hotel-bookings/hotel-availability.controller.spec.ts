import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { HotelAvailabilityController } from './hotel-availability.controller';
import { HotelBookingsService } from './hotel-bookings.service';

describe('HotelAvailabilityController', () => {
  let controller: HotelAvailabilityController;
  const hotelBookingsService = { viewAvailability: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HotelAvailabilityController],
      providers: [
        { provide: HotelBookingsService, useValue: hotelBookingsService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(HotelAvailabilityController);
  });

  it('views availability as the signed-in moderator (HTL-08)', async () => {
    const moderator = {
      id: 'user-id',
      role: Role.HOTEL_MODERATOR,
      sessionId: 'session-id',
    };
    const query = {
      startDate: '2026-12-01',
      endDate: '2026-12-03',
      page: 1,
      limit: 10,
    };
    const view = { hotelId: 'hotel-id', ...query, items: [], total: 0 };
    hotelBookingsService.viewAvailability.mockResolvedValue(view);

    await expect(
      controller.viewAvailability('hotel-id', moderator, query),
    ).resolves.toBe(view);
    expect(hotelBookingsService.viewAvailability).toHaveBeenCalledWith(
      'hotel-id',
      'user-id',
      query,
    );
  });
});
