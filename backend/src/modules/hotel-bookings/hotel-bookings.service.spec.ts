import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { keptRevenueExpr } from '../../common/booking/booking-analytics';
import { BookingStatus } from '../../common/enums/shared.enums';
import { HotelsService } from '../hotels/hotels.service';
import { AccountStatus } from '../users/users.enums';
import { NotificationsService } from '../notifications/notifications.service';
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
  const model = {
    find: jest.fn(),
    countDocuments: jest.fn(),
    exists: jest.fn(),
    aggregate: jest.fn(),
  };
  const reviewModel = { find: jest.fn(), countDocuments: jest.fn() };
  const hotelsService = {
    getDetails: jest.fn(),
    findRoomForDeletion: jest.fn(),
    listRoomNights: jest.fn(),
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
        { provide: NotificationsService, useValue: { notify: jest.fn() } },
        { provide: getConnectionToken(), useValue: {} },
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

  // BON-01: the database does the counting (the arithmetic is covered by the e2e suite on a real
  // MongoDB); these pin the filter it is given and how its result is read.
  describe('getAnalytics (BON-01)', () => {
    const facets = (byHotel: unknown[] = [], totals: unknown[] = []) => {
      model.aggregate.mockReturnValue({
        exec: jest.fn().mockResolvedValue([{ byHotel, totals }]),
      });
    };
    const pipeline = () =>
      model.aggregate.mock.calls[0][0] as Record<string, any>[];

    it('dates a reservation by its payment, else its creation, and filters by hotel and status', async () => {
      facets();
      const hotelId = new Types.ObjectId();
      const from = new Date('2026-10-01T00:00:00.000Z');

      await service.getAnalytics({
        periodFrom: from,
        status: BookingStatus.COMPLETED,
        providerId: hotelId.toString(),
      });

      expect(pipeline()[0]).toEqual({
        $match: {
          $or: [
            { confirmedAt: { $gte: from } },
            { confirmedAt: null, createdAt: { $gte: from } },
          ],
          status: BookingStatus.COMPLETED,
          hotelId,
        },
      });
      expect(pipeline()[1]).toEqual({
        $addFields: { revenueMinor: keptRevenueExpr },
      });
    });

    it('maps the per-hotel rows and the totals, and answers zeros when nothing matched', async () => {
      const hotelId = new Types.ObjectId();
      const counts = {
        totalBookings: 3,
        paidBookings: 2,
        cancelledBookings: 1,
        pendingBookings: 0,
        revenueMinor: 52_000,
      };
      facets([{ _id: hotelId, ...counts }], [{ _id: null, ...counts }]);

      const res = await service.getAnalytics({});
      expect(res.byHotel.get(hotelId.toString())).toEqual(counts);
      expect(res.totals).toEqual(counts);

      model.aggregate.mockReset();
      facets();
      const empty = await service.getAnalytics({});
      expect(empty.byHotel.size).toBe(0);
      expect(empty.totals).toEqual({
        totalBookings: 0,
        paidBookings: 0,
        cancelledBookings: 0,
        pendingBookings: 0,
        revenueMinor: 0,
      });
    });
  });

  describe('getHotelDetails', () => {
    const hotelId = new Types.ObjectId().toString();
    const query = {
      page: 2,
      limit: 5,
      roomsPage: 3,
      roomsLimit: 4,
    } as GetHotelDetailsQueryDto;
    // GEN-05: roomsPage / roomsLimit page availableRooms (page / limit page the reviews).
    const rooms = { page: 3, limit: 4 };

    beforeEach(() => {
      hotelsService.getDetails.mockResolvedValue({ id: hotelId });
      reviewModel.find.mockReturnValue(chain([]));
      reviewModel.countDocuments.mockReturnValue(chain(0));
      usersService.findPublicAuthorsByIds.mockResolvedValue(new Map());
    });

    it('asks for rooms only when both dates are present', async () => {
      await service.getHotelDetails(hotelId, query);
      expect(hotelsService.getDetails).toHaveBeenLastCalledWith(
        hotelId,
        undefined,
        rooms,
      );

      const stay = { checkInDate: '2030-01-01', checkOutDate: '2030-01-03' };
      await service.getHotelDetails(hotelId, Object.assign({}, query, stay));
      expect(hotelsService.getDetails).toHaveBeenLastCalledWith(
        hotelId,
        stay,
        rooms,
      );
    });

    it('does not read reviews when the hotel lookup fails', async () => {
      const failure = new Error('not found');
      hotelsService.getDetails.mockRejectedValue(failure);

      await expect(service.getHotelDetails(hotelId, query)).rejects.toBe(
        failure,
      );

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
      expect(result.reviews).toEqual({
        items: [],
        page: 2,
        limit: 5,
        total: 0,
      });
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
        new Map([
          [known.toString(), { name: 'Jane', status: AccountStatus.ACTIVE }],
        ]),
      );

      const { reviews } = await service.getHotelDetails(hotelId, query);

      expect(reviews.items).toEqual([
        {
          ...base,
          id: firstId.toString(),
          authorName: 'Jane',
          editedAt: null,
          replies: [],
          isHidden: false,
        },
        {
          ...base,
          id: secondId.toString(),
          authorName: 'Deleted user',
          editedAt: createdAt,
          replies: [],
          isHidden: false,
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
          [
            deactivated.toString(),
            { name: 'Gone User', status: AccountStatus.DEACTIVATED },
          ],
        ]),
      );

      const { reviews } = await service.getHotelDetails(hotelId, query);

      expect(reviews.items[0].authorName).toBe('Deleted user');
      expect(JSON.stringify(reviews)).not.toContain('Gone User');
    });
  });

  describe('deleteRoom (HTL-06)', () => {
    const room = { roomId: new Types.ObjectId() };
    const execResolving = (value: unknown) => ({
      exec: jest.fn().mockResolvedValue(value),
    });

    beforeEach(() => {
      hotelsService.findRoomForDeletion.mockResolvedValue(room);
      hotelsService.softDeleteRoom.mockResolvedValue(undefined);
      model.exists.mockReturnValue(execResolving(null));
    });

    it('deletes a room with no booking in any status', async () => {
      await service.deleteRoom('hotel-id', 'room-id', 'user-id');

      expect(hotelsService.findRoomForDeletion).toHaveBeenCalledWith(
        'hotel-id',
        'room-id',
        'user-id',
      );
      expect(model.exists).toHaveBeenCalledWith({
        'rooms.roomId': room.roomId,
      });
      expect(hotelsService.softDeleteRoom).toHaveBeenCalledWith(
        'hotel-id',
        room,
      );
    });

    it('refuses a room that has ever been booked and deletes nothing', async () => {
      model.exists.mockReturnValue(
        execResolving({ _id: new Types.ObjectId() }),
      );

      await expect(
        service.deleteRoom('hotel-id', 'room-id', 'user-id'),
      ).rejects.toMatchObject({
        response: { statusCode: 409, code: 'ROOM_HAS_BEEN_RESERVED' },
      });
      expect(hotelsService.softDeleteRoom).not.toHaveBeenCalled();
    });

    it('stops at the moderator check before looking at bookings', async () => {
      const denied = new Error('forbidden');
      hotelsService.findRoomForDeletion.mockRejectedValue(denied);

      await expect(
        service.deleteRoom('hotel-id', 'room-id', 'user-id'),
      ).rejects.toBe(denied);
      expect(model.exists).not.toHaveBeenCalled();
    });
  });

  describe('viewAvailability (HTL-08)', () => {
    const query = {
      startDate: '2099-01-01',
      endDate: '2099-01-04',
      page: 1,
      limit: 10,
    };
    const confirmed = new Types.ObjectId();
    const pending = new Types.ObjectId();
    const night = (
      localDate: string,
      status: string,
      bookingId: Types.ObjectId | null = null,
      blockedReason: string | null = null,
    ) => ({
      localDate,
      status,
      bookingId,
      blockedReason,
    });

    it('maps the stored statuses and attaches the reservation reference', async () => {
      hotelsService.listRoomNights.mockResolvedValue({
        rooms: [
          {
            roomId: 'room-1',
            roomNumber: '101',
            roomType: 'DOUBLE',
            nights: [
              night('2099-01-01', 'AVAILABLE'),
              night('2099-01-02', 'BOOKED', confirmed),
              night('2099-01-03', 'HELD', pending),
              night('2099-01-04', 'BLOCKED', null, 'Renovation'),
            ],
          },
          {
            roomId: 'room-2',
            roomNumber: '102',
            roomType: 'SUITE',
            nights: [],
          },
        ],
        total: 2,
        roomTypes: ['DOUBLE', 'SUITE'],
      });
      model.find.mockReturnValue(
        chain([
          { _id: confirmed, bookingReference: 'ABC123' },
          { _id: pending, bookingReference: null },
        ]),
      );

      const view = await service.viewAvailability('hotel-id', 'user-id', query);

      expect(hotelsService.listRoomNights).toHaveBeenCalledWith(
        'hotel-id',
        'user-id',
        '2099-01-01',
        '2099-01-04',
        { page: 1, limit: 10 },
        undefined,
      );
      expect(model.find).toHaveBeenCalledWith({
        _id: { $in: [confirmed, pending] },
      });
      expect(view).toEqual({
        hotelId: 'hotel-id',
        startDate: '2099-01-01',
        endDate: '2099-01-04',
        page: 1,
        limit: 10,
        total: 2,
        roomTypes: ['DOUBLE', 'SUITE'],
        items: [
          {
            roomId: 'room-1',
            roomNumber: '101',
            roomType: 'DOUBLE',
            nights: [
              {
                localDate: '2099-01-01',
                status: 'AVAILABLE',
                reservationReference: null,
                blockedReason: null,
              },
              {
                localDate: '2099-01-02',
                status: 'BOOKED',
                reservationReference: 'ABC123',
                blockedReason: null,
              },
              {
                localDate: '2099-01-03',
                status: 'BOOKED',
                reservationReference: null,
                blockedReason: null,
              },
              {
                localDate: '2099-01-04',
                status: 'BLOCKED',
                reservationReference: null,
                blockedReason: 'Renovation',
              },
            ],
          },
          {
            roomId: 'room-2',
            roomNumber: '102',
            roomType: 'SUITE',
            nights: [],
          },
        ],
      });
    });

    it('does not query bookings when no night is reserved', async () => {
      hotelsService.listRoomNights.mockResolvedValue({
        rooms: [
          {
            roomId: 'room-1',
            roomNumber: '101',
            roomType: 'DOUBLE',
            nights: [night('2099-01-01', 'AVAILABLE')],
          },
        ],
        total: 2,
        roomTypes: ['DOUBLE'],
      });

      await service.viewAvailability('hotel-id', 'user-id', query);

      expect(model.find).not.toHaveBeenCalled();
    });

    it('shows a null reference when the booking cannot be found', async () => {
      hotelsService.listRoomNights.mockResolvedValue({
        rooms: [
          {
            roomId: 'room-1',
            roomNumber: '101',
            roomType: 'DOUBLE',
            nights: [night('2099-01-02', 'BOOKED', confirmed)],
          },
        ],
        total: 2,
        roomTypes: ['DOUBLE'],
      });
      model.find.mockReturnValue(chain([]));

      const view = await service.viewAvailability('hotel-id', 'user-id', query);

      expect(view.items[0].nights[0]).toEqual(
        expect.objectContaining({
          status: 'BOOKED',
          reservationReference: null,
        }),
      );
    });

    it('passes moderator errors through', async () => {
      const denied = new Error('forbidden');
      hotelsService.listRoomNights.mockRejectedValue(denied);

      await expect(
        service.viewAvailability('hotel-id', 'user-id', query),
      ).rejects.toBe(denied);
    });
  });
});
