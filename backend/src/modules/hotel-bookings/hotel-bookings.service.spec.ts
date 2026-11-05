import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { BookingStatus } from '../../common/enums/shared.enums';
import { HotelBookingsService } from './hotel-bookings.service';
import { HotelBooking } from './schemas/hotel-booking.schema';

const chain = (result: unknown) => ({
  sort: jest.fn().mockReturnThis(),
  limit: jest.fn().mockReturnThis(),
  select: jest.fn().mockReturnThis(),
  lean: jest.fn().mockReturnThis(),
  exec: jest.fn().mockResolvedValue(result),
});

describe('HotelBookingsService', () => {
  let service: HotelBookingsService;
  const model = { find: jest.fn(), countDocuments: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HotelBookingsService,
        { provide: getModelToken(HotelBooking.name), useValue: model },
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
});
