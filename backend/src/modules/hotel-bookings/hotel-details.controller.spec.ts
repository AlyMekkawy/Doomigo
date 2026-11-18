import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { GetHotelDetailsQueryDto } from './dto/get-hotel-details-query.dto';
import { HotelBookingsService } from './hotel-bookings.service';
import { HotelDetailsController } from './hotel-details.controller';

describe('HotelDetailsController', () => {
  let controller: HotelDetailsController;
  const hotelBookingsService = {
    getHotelDetails: jest.fn(),
    listHotelReviews: jest.fn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HotelDetailsController],
      providers: [
        { provide: HotelBookingsService, useValue: hotelBookingsService },
      ],
    }).compile();

    controller = module.get(HotelDetailsController);
  });

  it('delegates to the service and returns its result', async () => {
    const details = { id: 'hotel-id' };
    const query = { page: 1, limit: 20 } as GetHotelDetailsQueryDto;
    hotelBookingsService.getHotelDetails.mockResolvedValue(details);

    await expect(controller.getDetails('hotel-id', query)).resolves.toBe(
      details,
    );
    expect(hotelBookingsService.getHotelDetails).toHaveBeenCalledWith(
      'hotel-id',
      query,
    );
  });

  it("lists a hotel's rating and reviews with the page asked for (HTL-24)", async () => {
    const page = {
      hotelId: 'hotel-id',
      avgRating: 4.5,
      reviewCount: 2,
      items: [],
      page: 2,
      limit: 5,
      total: 2,
    };
    hotelBookingsService.listHotelReviews.mockResolvedValue(page);

    await expect(
      controller.listReviews('hotel-id', { page: 2, limit: 5 }),
    ).resolves.toBe(page);
    expect(hotelBookingsService.listHotelReviews).toHaveBeenCalledWith(
      'hotel-id',
      { page: 2, limit: 5 },
    );
  });

  it.each(['getDetails', 'listReviews'] as const)(
    '%s is public: no guards (guests and registered users)',
    (name) => {
      const handler = Object.getOwnPropertyDescriptor(
        HotelDetailsController.prototype,
        name,
      )!.value as object;
      expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toBeUndefined();
    },
  );
});
