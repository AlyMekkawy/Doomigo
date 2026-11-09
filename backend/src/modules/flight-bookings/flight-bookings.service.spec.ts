import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { BookingStatus } from '../../common/enums/shared.enums';
import { FlightBookingsService } from './flight-bookings.service';
import { FlightBooking } from './schemas/flight-booking.schema';

const chain = (result: unknown) => {
  const query = {
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(result),
  };
  return query;
};

const snapshot = (airlineId: Types.ObjectId, airlineName: string, dep: string, arr: string) => ({
  flightSnapshot: {
    airlineId,
    airlineName,
    departureUtc: new Date(dep),
    arrivalUtc: new Date(arr),
  },
});

describe('FlightBookingsService', () => {
  let service: FlightBookingsService;
  const model = { find: jest.fn(), countDocuments: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightBookingsService,
        { provide: getModelToken(FlightBooking.name), useValue: model },
      ],
    }).compile();

    service = module.get(FlightBookingsService);
  });

  describe('listForAdmin (ACC-17)', () => {
    it('filters by status and booking-date window, newest first, limited to take', async () => {
      const find = chain([]);
      model.find.mockReturnValue(find);
      model.countDocuments.mockReturnValue(chain(4));
      const createdFrom = new Date('2026-10-01T00:00:00Z');
      const createdBefore = new Date('2026-10-04T00:00:00Z');

      const result = await service.listForAdmin({
        status: BookingStatus.CANCELLED,
        createdFrom,
        createdBefore,
        take: 40,
      });

      const expected = {
        status: BookingStatus.CANCELLED,
        createdAt: { $gte: createdFrom, $lt: createdBefore },
      };
      expect(model.find).toHaveBeenCalledWith(expected);
      expect(model.countDocuments).toHaveBeenCalledWith(expected);
      expect(find.sort).toHaveBeenCalledWith({ createdAt: -1, _id: -1 });
      expect(find.limit).toHaveBeenCalledWith(40);
      expect(result).toEqual({ rows: [], total: 4 });
    });

    it('uses an open-ended date bound and no filter when none is given', async () => {
      model.find.mockReturnValue(chain([]));
      model.countDocuments.mockReturnValue(chain(0));
      const createdBefore = new Date('2026-10-04T00:00:00Z');

      await service.listForAdmin({ createdBefore, take: 20 });
      await service.listForAdmin({ take: 20 });

      expect(model.find).toHaveBeenNthCalledWith(1, { createdAt: { $lt: createdBefore } });
      expect(model.find).toHaveBeenNthCalledWith(2, {});
    });

    it('maps snapshots to distinct airlines and the overall travel window', async () => {
      const sky = new Types.ObjectId();
      const blue = new Types.ObjectId();
      const id = new Types.ObjectId();
      const userId = new Types.ObjectId();
      const createdAt = new Date('2026-10-03T00:00:00Z');
      model.find.mockReturnValue(
        chain([
          {
            _id: id,
            userId,
            bookingReference: null,
            segments: [
              snapshot(sky, 'Sky Air', '2026-11-10T08:00:00Z', '2026-11-10T13:00:00Z'),
              snapshot(blue, 'Blue Wings', '2026-11-17T09:30:00Z', '2026-11-17T14:30:00Z'),
              snapshot(sky, 'Sky Air', '2026-11-18T09:30:00Z', '2026-11-18T10:30:00Z'),
            ],
            priceSnapshot: { totalMinor: 60_000, currency: 'USD' },
            status: BookingStatus.PENDING_PAYMENT,
            createdAt,
          },
        ]),
      );
      model.countDocuments.mockReturnValue(chain(1));

      const { rows } = await service.listForAdmin({ take: 20 });

      expect(rows).toEqual([
        {
          id: id.toString(),
          userId: userId.toString(),
          reference: null,
          airlines: [
            { id: sky.toString(), name: 'Sky Air' },
            { id: blue.toString(), name: 'Blue Wings' },
          ],
          travelStart: new Date('2026-11-10T08:00:00Z'),
          travelEnd: new Date('2026-11-18T10:30:00Z'),
          amount: { totalMinor: 60_000, currency: 'USD' },
          status: BookingStatus.PENDING_PAYMENT,
          createdAt,
        },
      ]);
    });
  });
});
