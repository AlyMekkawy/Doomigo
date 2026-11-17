import { Test, TestingModule } from '@nestjs/testing';

import { GetHotelDetailsQueryDto } from './dto/get-hotel-details-query.dto';
import { HotelBookingsService } from './hotel-bookings.service';
import { HotelDetailsController } from './hotel-details.controller';

describe('HotelDetailsController', () => {
  let controller: HotelDetailsController;
  const hotelBookingsService = { getHotelDetails: jest.fn() };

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
});
