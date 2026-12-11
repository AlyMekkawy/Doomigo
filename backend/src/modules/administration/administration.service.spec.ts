import { Test, TestingModule } from '@nestjs/testing';

import { BookingStatus } from '../../common/enums/shared.enums';
import type { AdminFlightBookingRow } from '../flight-bookings/flight-bookings.service';
import { FlightBookingsService } from '../flight-bookings/flight-bookings.service';
import type { AdminHotelBookingRow } from '../hotel-bookings/hotel-bookings.service';
import { HotelBookingsService } from '../hotel-bookings/hotel-bookings.service';
import { HotelsService } from '../hotels/hotels.service';
import { FlightsService } from '../flights/flights.service';
import { UsersService } from '../users/users.service';
import { AdminBookingType } from './administration.enums';
import { AdministrationService } from './administration.service';

const amount = { totalMinor: 100, currency: 'EGP' };

const flight = (id: string, createdAt: string, userId = 'u1'): AdminFlightBookingRow => ({
  id,
  userId,
  reference: `F${id}`,
  airlines: [{ id: 'a1', name: 'Sky Air' }],
  travelStart: new Date('2026-11-10T08:00:00Z'),
  travelEnd: new Date('2026-11-10T13:00:00Z'),
  // Cairo (UTC+2) to London (UTC+0) in November.
  travelStartLocal: { local: '2026-11-10T10:00', timeZone: 'Africa/Cairo', utcOffset: '+02:00' },
  travelEndLocal: { local: '2026-11-10T13:00', timeZone: 'Europe/London', utcOffset: '+00:00' },
  amount,
  status: BookingStatus.CONFIRMED,
  createdAt: new Date(createdAt),
});

const hotel = (id: string, createdAt: string, userId = 'u2', hotelId = 'h1'): AdminHotelBookingRow => ({
  id,
  userId,
  hotelId,
  reference: null,
  checkInDate: '2026-12-01',
  checkOutDate: '2026-12-04',
  amount,
  status: BookingStatus.PENDING_PAYMENT,
  createdAt: new Date(createdAt),
});

describe('AdministrationService', () => {
  let service: AdministrationService;
  const flightBookingsService = { listForAdmin: jest.fn() };
  const hotelBookingsService = { listForAdmin: jest.fn() };
  const hotelsService = { findNamesByIds: jest.fn(), findAllSummaries: jest.fn() };
  const flightsService = { findNamesByIds: jest.fn(), findAllSummaries: jest.fn() };
  const usersService = { findSummariesByIds: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    usersService.findSummariesByIds.mockResolvedValue(
      new Map([
        ['u1', { name: 'Jane', email: 'jane@example.com' }],
        ['u2', { name: 'Mark', email: 'mark@example.com' }],
      ]),
    );
    hotelsService.findNamesByIds.mockResolvedValue(new Map([['h1', 'Nile Palace']]));
    flightsService.findNamesByIds.mockResolvedValue(new Map());
    flightsService.findAllSummaries.mockResolvedValue([]);
    hotelsService.findAllSummaries.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdministrationService,
        { provide: FlightBookingsService, useValue: flightBookingsService },
        { provide: HotelBookingsService, useValue: hotelBookingsService },
        { provide: HotelsService, useValue: hotelsService },
        { provide: FlightsService, useValue: flightsService },
        { provide: UsersService, useValue: usersService },
      ],
    }).compile();

    service = module.get(AdministrationService);
  });

  describe('listBookings (ACC-17)', () => {
    it('refuses pages deeper than the 10 000-row window without querying', async () => {
      await expect(
        service.listBookings({ page: 101, limit: 100 }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          details: { page: [expect.any(String)] },
        }),
      });
      expect(flightBookingsService.listForAdmin).not.toHaveBeenCalled();
      expect(hotelBookingsService.listForAdmin).not.toHaveBeenCalled();
    });

    it('serves the deepest page inside the window', async () => {
      flightBookingsService.listForAdmin.mockResolvedValue({ rows: [], total: 0 });
      hotelBookingsService.listForAdmin.mockResolvedValue({ rows: [], total: 0 });

      await service.listBookings({ page: 100, limit: 100 });

      expect(flightBookingsService.listForAdmin).toHaveBeenCalledWith(
        expect.objectContaining({ take: 10_000 }),
      );
    });

    it('merges both types newest first, slices the page and sums the totals', async () => {
      flightBookingsService.listForAdmin.mockResolvedValue({
        rows: [flight('f3', '2026-10-06T00:00:00Z'), flight('f1', '2026-10-01T00:00:00Z')],
        total: 3,
      });
      hotelBookingsService.listForAdmin.mockResolvedValue({
        rows: [hotel('h5', '2026-10-05T00:00:00Z'), hotel('h2', '2026-10-02T00:00:00Z')],
        total: 9,
      });

      const result = await service.listBookings({ page: 2, limit: 2 });

      expect(flightBookingsService.listForAdmin).toHaveBeenCalledWith({
        status: undefined,
        createdFrom: undefined,
        createdBefore: undefined,
        take: 4,
      });
      expect(result.items.map((i) => i.id)).toEqual(['h2', 'f1']);
      expect(result).toMatchObject({ page: 2, limit: 2, total: 12 });
    });

    it('breaks createdAt ties by id descending', async () => {
      const at = '2026-10-01T00:00:00Z';
      flightBookingsService.listForAdmin.mockResolvedValue({ rows: [flight('aa', at)], total: 1 });
      hotelBookingsService.listForAdmin.mockResolvedValue({ rows: [hotel('bb', at)], total: 1 });

      const result = await service.listBookings({ page: 1, limit: 20 });

      expect(result.items.map((i) => i.id)).toEqual(['bb', 'aa']);
    });

    it('turns inclusive from/to days into a [from, to + 1 day) window', async () => {
      flightBookingsService.listForAdmin.mockResolvedValue({ rows: [], total: 0 });
      hotelBookingsService.listForAdmin.mockResolvedValue({ rows: [], total: 0 });

      await service.listBookings({
        page: 1,
        limit: 20,
        status: BookingStatus.CANCELLED,
        from: '2026-10-02',
        to: '2026-10-31',
      });

      expect(hotelBookingsService.listForAdmin).toHaveBeenCalledWith({
        status: BookingStatus.CANCELLED,
        createdFrom: new Date('2026-10-02T00:00:00.000Z'),
        createdBefore: new Date('2026-11-01T00:00:00.000Z'),
        take: 20,
      });
    });

    it.each([
      [AdminBookingType.FLIGHT, flightBookingsService, hotelBookingsService],
      [AdminBookingType.HOTEL, hotelBookingsService, flightBookingsService],
    ])('queries only the %s module when filtered by type', async (type, used, unused) => {
      used.listForAdmin.mockResolvedValue({ rows: [], total: 0 });

      const result = await service.listBookings({ page: 1, limit: 20, type });

      expect(used.listForAdmin).toHaveBeenCalledTimes(1);
      expect(unused.listForAdmin).not.toHaveBeenCalled();
      expect(result).toEqual({ items: [], page: 1, limit: 20, total: 0 });
      expect(usersService.findSummariesByIds).not.toHaveBeenCalled();
      expect(hotelsService.findNamesByIds).not.toHaveBeenCalled();
    });

    it('resolves users and hotel names for the page rows only and maps both shapes', async () => {
      flightBookingsService.listForAdmin.mockResolvedValue({
        rows: [flight('f1', '2026-10-03T00:00:00Z', 'u1'), flight('f0', '2026-09-01T00:00:00Z', 'u9')],
        total: 2,
      });
      hotelBookingsService.listForAdmin.mockResolvedValue({
        rows: [hotel('h1', '2026-10-02T00:00:00Z', 'u2', 'h1'), hotel('h0', '2026-08-01T00:00:00Z', 'u8', 'h8')],
        total: 2,
      });

      const result = await service.listBookings({ page: 1, limit: 2 });

      expect(usersService.findSummariesByIds).toHaveBeenCalledWith(['u1', 'u2']);
      expect(hotelsService.findNamesByIds).toHaveBeenCalledWith(['h1']);
      expect(result.items).toEqual([
        {
          id: 'f1',
          type: AdminBookingType.FLIGHT,
          reference: 'Ff1',
          user: { id: 'u1', name: 'Jane', email: 'jane@example.com' },
          providers: [{ id: 'a1', name: 'Sky Air' }],
          travelStart: '2026-11-10T08:00:00.000Z',
          travelEnd: '2026-11-10T13:00:00.000Z',
          // GEN-06: flight rows also show the times in each airport's local time zone.
          travelStartLocal: '2026-11-10T10:00',
          travelStartTimeZone: 'Africa/Cairo',
          travelStartUtcOffset: '+02:00',
          travelEndLocal: '2026-11-10T13:00',
          travelEndTimeZone: 'Europe/London',
          travelEndUtcOffset: '+00:00',
          amount,
          status: BookingStatus.CONFIRMED,
          bookedAt: new Date('2026-10-03T00:00:00Z'),
        },
        {
          id: 'h1',
          type: AdminBookingType.HOTEL,
          reference: null,
          user: { id: 'u2', name: 'Mark', email: 'mark@example.com' },
          providers: [{ id: 'h1', name: 'Nile Palace' }],
          travelStart: '2026-12-01',
          travelEnd: '2026-12-04',
          amount,
          status: BookingStatus.PENDING_PAYMENT,
          bookedAt: new Date('2026-10-02T00:00:00Z'),
        },
      ]);
    });

    it('returns user null when the account record is missing', async () => {
      flightBookingsService.listForAdmin.mockResolvedValue({
        rows: [flight('f1', '2026-10-03T00:00:00Z', 'missing')],
        total: 1,
      });

      const result = await service.listBookings({ page: 1, limit: 20, type: AdminBookingType.FLIGHT });

      expect(result.items[0].user).toBeNull();
    });
  });
});
