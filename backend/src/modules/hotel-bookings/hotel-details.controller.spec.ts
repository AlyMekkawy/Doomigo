import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard';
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
    })
      .overrideGuard(OptionalJwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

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
      undefined,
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
      controller.listReviews('hotel-id', {
        page: 2,
        limit: 5,
        unanswered: true,
      }),
    ).resolves.toBe(page);
    expect(hotelBookingsService.listHotelReviews).toHaveBeenCalledWith(
      'hotel-id',
      { page: 2, limit: 5, unanswered: true },
      undefined,
    );
  });

  // GEN-10: the session is optional (it only lets admins and reviewers see hidden reviews).
  it.each(['getDetails', 'listReviews'] as const)(
    '%s is public: only the optional session guard (guests and registered users)',
    (name) => {
      const handler = Object.getOwnPropertyDescriptor(
        HotelDetailsController.prototype,
        name,
      )!.value as object;
      expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([
        OptionalJwtAuthGuard,
      ]);
    },
  );

  it('passes the signed-in viewer on, so hidden reviews reach only their reviewer and admins (GEN-10)', async () => {
    const viewer = { id: 'u1', role: Role.ADMIN, sessionId: 's1' };
    const query = { page: 1, limit: 10 } as GetHotelDetailsQueryDto;

    await controller.getDetails('hotel-id', query, viewer);
    await controller.listReviews('hotel-id', { page: 1, limit: 10 }, viewer);

    expect(hotelBookingsService.getHotelDetails).toHaveBeenCalledWith(
      'hotel-id',
      query,
      viewer,
    );
    expect(hotelBookingsService.listHotelReviews).toHaveBeenCalledWith(
      'hotel-id',
      { page: 1, limit: 10 },
      viewer,
    );
  });
});
