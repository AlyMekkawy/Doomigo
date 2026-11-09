import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { BookingStatus } from '../../common/enums/shared.enums';
import { HotelsService } from '../hotels/hotels.service';
import { AccountStatus } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { GetHotelDetailsQueryDto } from './dto/get-hotel-details-query.dto';
import { HotelBookingsService } from './hotel-bookings.service';
import { HotelBooking } from './schemas/hotel-booking.schema';
import { Review } from './schemas/review.schema';

const chain = (result: unknown) => ({
  sort: jest.fn().mockReturnThis(),
  skip: jest.fn().mockReturnThis(),
  limit: jest.fn().mockReturnThis(),
  select: jest.fn().mockReturnThis(),
  lean: jest.fn().mockReturnThis(),
  exec: jest.fn().mockResolvedValue(result),
});

describe('HotelBookingsService', () => {
  let service: HotelBookingsService;
  const model = { find: jest.fn(), countDocuments: jest.fn(), exists: jest.fn() };
  const reviewModel = { find: jest.fn(), countDocuments: jest.fn() };
  const hotelsService = {
    getDetails: jest.fn(),
    findRoomForDeletion: jest.fn(),
    softDeleteRoom: jest.fn(),
  };
  const usersService = { findPublicAuthorsByIds: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HotelBookingsService,
        { provide: getModelToken(HotelBooking.name), useValue: model },
        { provide: getModelToken(Review.name), useValue: reviewModel },
        { provide: HotelsService, useValue: hotelsService },
        { provide: UsersService, useValue: usersService },
      ],
    }).compile();

    service = module.get(HotelBookingsService);
  });

  describe('listForAdmin (ACC-17)', () => {
    it('filters, sorts newest first, limits to take and maps each row', async () => {
      const id = new Types.ObjectId();
      const userId = new Types.ObjectId();
      const hotelId = new Types.ObjectId();
      const createdAt = new Date('2026-10-02T09:00:00Z');
      const createdFrom = new Date('2026-10-01T00:00:00Z');
      const find = chain([
        {
          _id: id,
          userId,
          hotelId,
          bookingReference: 'HTL001',
          checkInDate: '2026-12-01',
          checkOutDate: '2026-12-04',
          priceSnapshot: { totalMinor: 45_000, currency: 'USD' },
          status: BookingStatus.COMPLETED,
          createdAt,
        },
      ]);
      model.find.mockReturnValue(find);
      model.countDocuments.mockReturnValue(chain(7));

      const result = await service.listForAdmin({
        status: BookingStatus.COMPLETED,
        createdFrom,
        take: 10,
      });

      const expected = {
        status: BookingStatus.COMPLETED,
        createdAt: { $gte: createdFrom },
      };
      expect(model.find).toHaveBeenCalledWith(expected);
      expect(model.countDocuments).toHaveBeenCalledWith(expected);
      expect(find.sort).toHaveBeenCalledWith({ createdAt: -1, _id: -1 });
      expect(find.limit).toHaveBeenCalledWith(10);
      expect(result).toEqual({
        rows: [
          {
            id: id.toString(),
            userId: userId.toString(),
            hotelId: hotelId.toString(),
            reference: 'HTL001',
            checkInDate: '2026-12-01',
            checkOutDate: '2026-12-04',
            amount: { totalMinor: 45_000, currency: 'USD' },
            status: BookingStatus.COMPLETED,
            createdAt,
          },
        ],
        total: 7,
      });
    });
  });

  describe('getHotelDetails', () => {
    const hotelId = new Types.ObjectId().toString();
    const query = { page: 2, limit: 5 } as GetHotelDetailsQueryDto;

    beforeEach(() => {
      hotelsService.getDetails.mockResolvedValue({ id: hotelId });
      reviewModel.find.mockReturnValue(chain([]));
      reviewModel.countDocuments.mockReturnValue(chain(0));
      usersService.findPublicAuthorsByIds.mockResolvedValue(new Map());
    });

    it('asks for rooms only when both dates are present', async () => {
      await service.getHotelDetails(hotelId, query);
      expect(hotelsService.getDetails).toHaveBeenLastCalledWith(hotelId, undefined);

      const stay = { checkInDate: '2030-01-01', checkOutDate: '2030-01-03' };
      await service.getHotelDetails(hotelId, Object.assign({}, query, stay));
      expect(hotelsService.getDetails).toHaveBeenLastCalledWith(hotelId, stay);
    });

    it('does not read reviews when the hotel lookup fails', async () => {
      const failure = new Error('not found');
      hotelsService.getDetails.mockRejectedValue(failure);

      await expect(service.getHotelDetails(hotelId, query)).rejects.toBe(failure);

      expect(reviewModel.find).not.toHaveBeenCalled();
    });

    it('filters out hidden reviews and applies pagination', async () => {
      const find = chain([]);
      reviewModel.find.mockReturnValue(find);

      const result = await service.getHotelDetails(hotelId, query);

      const expected = { hotelId, 'moderation.isHidden': false };
      expect(reviewModel.find).toHaveBeenCalledWith(expected);
      expect(reviewModel.countDocuments).toHaveBeenCalledWith(expected);
      expect(find.sort).toHaveBeenCalledWith({ createdAt: -1, _id: -1 });
      expect(find.skip).toHaveBeenCalledWith(5);
      expect(find.limit).toHaveBeenCalledWith(5);
      expect(result.reviews).toEqual({ items: [], page: 2, limit: 5, total: 0 });
    });

    it('maps reviews to the author name, or null if the author is gone', async () => {
      const known = new Types.ObjectId();
      const gone = new Types.ObjectId();
      const createdAt = new Date('2026-01-01T00:00:00Z');
      const base = { rating: 5, text: 'Great', createdAt };
      const firstId = new Types.ObjectId();
      const secondId = new Types.ObjectId();
      reviewModel.find.mockReturnValue(
        chain([
          { ...base, _id: firstId, authorUserId: known },
          { ...base, _id: secondId, authorUserId: gone, editedAt: createdAt },
        ]),
      );
      reviewModel.countDocuments.mockReturnValue(chain(2));
      usersService.findPublicAuthorsByIds.mockResolvedValue(
        new Map([[known.toString(), { name: 'Jane', status: AccountStatus.ACTIVE }]]),
      );

      const { reviews } = await service.getHotelDetails(hotelId, query);

      expect(reviews.items).toEqual([
        { ...base, id: firstId.toString(), authorName: 'Jane', editedAt: null },
        {
          ...base,
          id: secondId.toString(),
          authorName: 'Deleted user',
          editedAt: createdAt,
        },
      ]);
    });

    it('shows a deactivated reviewer as "Deleted user", never their name (ACC-12)', async () => {
      const deactivated = new Types.ObjectId();
      reviewModel.find.mockReturnValue(
        chain([
          {
            _id: new Types.ObjectId(),
            authorUserId: deactivated,
            rating: 4,
            text: 'Fine',
            createdAt: new Date('2026-01-02T00:00:00Z'),
          },
        ]),
      );
      reviewModel.countDocuments.mockReturnValue(chain(1));
      usersService.findPublicAuthorsByIds.mockResolvedValue(
        new Map([
          [deactivated.toString(), { name: 'Gone User', status: AccountStatus.DEACTIVATED }],
        ]),
      );

      const { reviews } = await service.getHotelDetails(hotelId, query);

      expect(reviews.items[0].authorName).toBe('Deleted user');
      expect(JSON.stringify(reviews)).not.toContain('Gone User');
    });
  });
});
