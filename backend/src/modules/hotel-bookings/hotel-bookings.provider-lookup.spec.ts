import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { BookingStatus } from '../../common/enums/shared.enums';
import { HotelsService } from '../hotels/hotels.service';
import { NotificationsService } from '../notifications/notifications.service';
import { UsersService } from '../users/users.service';
import { HotelBookingsService } from './hotel-bookings.service';
import { HotelBooking } from './schemas/hotel-booking.schema';
import { Review } from './schemas/review.schema';

// ACC-15: who to notify when a hotel is deactivated. Kept apart from
// hotel-bookings.service.spec.ts.
describe('HotelBookingsService.findUserIdsWithUpcomingStays (ACC-15)', () => {
  let service: HotelBookingsService;
  const hotelBookingModel = { distinct: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HotelBookingsService,
        {
          provide: getModelToken(HotelBooking.name),
          useValue: hotelBookingModel,
        },
        { provide: getModelToken(Review.name), useValue: {} },
        { provide: HotelsService, useValue: {} },
        { provide: UsersService, useValue: {} },
        // HTL-23: completion transactions and the REVIEW_ELIGIBLE notification.
        { provide: getConnectionToken(), useValue: {} },
        { provide: NotificationsService, useValue: { notify: jest.fn() } },
      ],
    }).compile();

    service = module.get(HotelBookingsService);
  });

  it('returns the distinct travelers whose Confirmed stay ends today or later', async () => {
    const hotelId = new Types.ObjectId();
    const travelers = [new Types.ObjectId(), new Types.ObjectId()];
    hotelBookingModel.distinct.mockReturnValue({
      exec: jest.fn().mockResolvedValue(travelers),
    });

    await expect(
      service.findUserIdsWithUpcomingStays(hotelId.toString(), '2026-11-09'),
    ).resolves.toBe(travelers);
    expect(hotelBookingModel.distinct).toHaveBeenCalledWith('userId', {
      hotelId,
      status: BookingStatus.CONFIRMED,
      checkOutDate: { $gte: '2026-11-09' },
    });
  });
});
