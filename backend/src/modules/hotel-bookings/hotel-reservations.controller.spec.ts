import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { BookingStatus, Role } from '../../common/enums/shared.enums';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { HotelBookingsService } from './hotel-bookings.service';
import { HotelReservationsController } from './hotel-reservations.controller';

describe('HotelReservationsController', () => {
  let controller: HotelReservationsController;
  const hotelBookingsService = { listForHotel: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HotelReservationsController],
      providers: [
        { provide: HotelBookingsService, useValue: hotelBookingsService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(HotelReservationsController);
  });

  it('needs a session and the hotel moderator role (ACC-11)', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, HotelReservationsController),
    ).toEqual([JwtAuthGuard, RolesGuard]);
    expect(Reflect.getMetadata(ROLES_KEY, HotelReservationsController)).toEqual(
      [Role.HOTEL_MODERATOR],
    );
  });

  it("lists the hotel's reservations as the signed-in moderator (HTL-22)", async () => {
    const moderator = {
      id: 'user-id',
      role: Role.HOTEL_MODERATOR,
      sessionId: 'session-id',
      emailVerified: true,
    };
    const query = {
      status: BookingStatus.CONFIRMED,
      from: '2026-12-01',
      to: '2026-12-31',
      checkInDate: '2026-12-03',
      page: 1,
      limit: 10,
    } as const;
    const page = { items: [], page: 1, limit: 10, total: 0 };
    hotelBookingsService.listForHotel.mockResolvedValue(page);

    await expect(controller.list('hotel-id', moderator, query)).resolves.toBe(
      page,
    );
    expect(hotelBookingsService.listForHotel).toHaveBeenCalledWith(
      'hotel-id',
      'user-id',
      query,
    );
  });
});
