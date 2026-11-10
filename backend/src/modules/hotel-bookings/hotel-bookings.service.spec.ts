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
  const model = {
    find: jest.fn(),
    countDocuments: jest.fn(),
    exists: jest.fn(),
    updateMany: jest.fn(),
  };
  const reviewModel = { find: jest.fn(), countDocuments: jest.fn() };
  const hotelsService = {
    findCheckOutRules: jest.fn(),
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
      ],
    }).compile();

    service = module.get(HotelBookingsService);
  });

  describe('completeFinishedStays (GEN-11)', () => {
    // 2026-11-10 10:00 UTC is 12:00 in Cairo (UTC+2) and 2026-11-09 23:00 in Pago Pago (UTC-11).
    const now = new Date('2026-11-10T10:00:00Z');
    const stay = (
      checkOutDate: string,
      policySnapshot: { checkOutTime: string; timeZone: string } | null,
      hotelId = new Types.ObjectId(),
    ) => ({ _id: new Types.ObjectId(), hotelId, checkOutDate, policySnapshot });
    const cairo = (checkOutTime: string) => ({
      checkOutTime,
      timeZone: 'Africa/Cairo',
    });

    it('completes Confirmed stays whose local check-out time has passed, conditionally', async () => {
      const ended = stay('2026-11-10', cairo('11:59'));
      const exactlyNow = stay('2026-11-10', cairo('12:00'));
      const later = stay('2026-11-10', cairo('12:01'));
      const earlierDay = stay('2026-11-09', cairo('23:59'));
      const notYetInPagoPago = stay('2026-11-10', {
        checkOutTime: '11:00',
        timeZone: 'Pacific/Pago_Pago',
      });
      const find = chain([ended, exactlyNow, later, earlierDay, notYetInPagoPago]);
      model.find.mockReturnValue(find);
      model.updateMany.mockReturnValue(chain({ modifiedCount: 3 }));

      await expect(service.completeFinishedStays(now)).resolves.toEqual({
        completed: 3,
      });

      // Candidates: Confirmed, checking out no later than the date in UTC+14 (2026-11-11).
      expect(model.find).toHaveBeenCalledWith({
        status: BookingStatus.CONFIRMED,
        checkOutDate: { $lte: '2026-11-11' },
      });
      expect(model.updateMany).toHaveBeenCalledWith(
        {
          _id: { $in: [ended._id, exactlyNow._id, earlierDay._id] },
          status: BookingStatus.CONFIRMED,
        },
        { $set: { status: BookingStatus.COMPLETED, completedAt: now } },
      );
      expect(hotelsService.findCheckOutRules).not.toHaveBeenCalled();
    });

    it("falls back to the hotel's own check-out rule when the booking has no snapshot", async () => {
      const hotelId = new Types.ObjectId();
      const unknownHotel = new Types.ObjectId();
      const fallback = stay('2026-11-10', null, hotelId);
      const orphan = stay('2026-11-01', null, unknownHotel);
      model.find.mockReturnValue(chain([fallback, orphan]));
      hotelsService.findCheckOutRules.mockResolvedValue(
        new Map([[hotelId.toString(), cairo('11:00')]]),
      );
      model.updateMany.mockReturnValue(chain({ modifiedCount: 1 }));

      await service.completeFinishedStays(now);

      expect(hotelsService.findCheckOutRules).toHaveBeenCalledWith([
        hotelId,
        unknownHotel,
      ]);
      expect(model.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ _id: { $in: [fallback._id] } }),
        expect.anything(),
      );
    });

    it('writes nothing when no stay has ended', async () => {
      model.find.mockReturnValue(chain([stay('2026-11-10', cairo('18:00'))]));

      await expect(service.completeFinishedStays(now)).resolves.toEqual({
        completed: 0,
      });
      expect(model.updateMany).not.toHaveBeenCalled();
    });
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

  describe('deleteRoom (HTL-06)', () => {
    const room = { roomId: new Types.ObjectId() };
    const execResolving = (value: unknown) => ({ exec: jest.fn().mockResolvedValue(value) });

    beforeEach(() => {
      hotelsService.findRoomForDeletion.mockResolvedValue(room);
      hotelsService.softDeleteRoom.mockResolvedValue(undefined);
      model.exists.mockReturnValue(execResolving(null));
    });

    it('deletes a room with no booking in any status', async () => {
      await service.deleteRoom('hotel-id', 'room-id', 'user-id');

      expect(hotelsService.findRoomForDeletion).toHaveBeenCalledWith('hotel-id', 'room-id', 'user-id');
      expect(model.exists).toHaveBeenCalledWith({ 'rooms.roomId': room.roomId });
      expect(hotelsService.softDeleteRoom).toHaveBeenCalledWith('hotel-id', room);
    });

    it('refuses a room that has ever been booked and deletes nothing', async () => {
      model.exists.mockReturnValue(execResolving({ _id: new Types.ObjectId() }));

      await expect(service.deleteRoom('hotel-id', 'room-id', 'user-id')).rejects.toMatchObject({
        response: { statusCode: 409, code: 'ROOM_HAS_BEEN_RESERVED' },
      });
      expect(hotelsService.softDeleteRoom).not.toHaveBeenCalled();
    });

    it("stops at the moderator check before looking at bookings", async () => {
      const denied = new Error('forbidden');
      hotelsService.findRoomForDeletion.mockRejectedValue(denied);

      await expect(service.deleteRoom('hotel-id', 'room-id', 'user-id')).rejects.toBe(denied);
      expect(model.exists).not.toHaveBeenCalled();
    });
  });

  describe('viewAvailability (HTL-08)', () => {
    const query = { startDate: '2099-01-01', endDate: '2099-01-04' };
    const confirmed = new Types.ObjectId();
    const pending = new Types.ObjectId();
    const night = (localDate: string, status: string, bookingId: Types.ObjectId | null = null, blockedReason: string | null = null) => ({
      localDate,
      status,
      bookingId,
      blockedReason,
    });

    it('maps the stored statuses and attaches the reservation reference', async () => {
      hotelsService.listRoomNights.mockResolvedValue([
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
        { roomId: 'room-2', roomNumber: '102', roomType: 'SUITE', nights: [] },
      ]);
      model.find.mockReturnValue(
        chain([
          { _id: confirmed, bookingReference: 'ABC123' },
          { _id: pending, bookingReference: null },
        ]),
      );

      const view = await service.viewAvailability('hotel-id', 'user-id', query);

      expect(hotelsService.listRoomNights).toHaveBeenCalledWith('hotel-id', 'user-id', '2099-01-01', '2099-01-04');
      expect(model.find).toHaveBeenCalledWith({ _id: { $in: [confirmed, pending] } });
      expect(view).toEqual({
        hotelId: 'hotel-id',
        ...query,
        rooms: [
          {
            roomId: 'room-1',
            roomNumber: '101',
            roomType: 'DOUBLE',
            nights: [
              { localDate: '2099-01-01', status: 'AVAILABLE', reservationReference: null, blockedReason: null },
              { localDate: '2099-01-02', status: 'BOOKED', reservationReference: 'ABC123', blockedReason: null },
              { localDate: '2099-01-03', status: 'BOOKED', reservationReference: null, blockedReason: null },
              { localDate: '2099-01-04', status: 'BLOCKED', reservationReference: null, blockedReason: 'Renovation' },
            ],
          },
          { roomId: 'room-2', roomNumber: '102', roomType: 'SUITE', nights: [] },
        ],
      });
    });

    it('does not query bookings when no night is reserved', async () => {
      hotelsService.listRoomNights.mockResolvedValue([
        { roomId: 'room-1', roomNumber: '101', roomType: 'DOUBLE', nights: [night('2099-01-01', 'AVAILABLE')] },
      ]);

      await service.viewAvailability('hotel-id', 'user-id', query);

      expect(model.find).not.toHaveBeenCalled();
    });

    it('shows a null reference when the booking cannot be found', async () => {
      hotelsService.listRoomNights.mockResolvedValue([
        { roomId: 'room-1', roomNumber: '101', roomType: 'DOUBLE', nights: [night('2099-01-02', 'BOOKED', confirmed)] },
      ]);
      model.find.mockReturnValue(chain([]));

      const view = await service.viewAvailability('hotel-id', 'user-id', query);

      expect(view.rooms[0].nights[0]).toEqual(
        expect.objectContaining({ status: 'BOOKED', reservationReference: null }),
      );
    });

    it('passes moderator errors through', async () => {
      const denied = new Error('forbidden');
      hotelsService.listRoomNights.mockRejectedValue(denied);

      await expect(service.viewAvailability('hotel-id', 'user-id', query)).rejects.toBe(denied);
    });
  });
});
