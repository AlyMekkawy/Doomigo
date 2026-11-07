import { Test, TestingModule } from '@nestjs/testing';

import { BookingStatus } from '../../common/enums/shared.enums';
import type { AdminFlightBookingRow } from '../flight-bookings/flight-bookings.service';
import { FlightBookingsService } from '../flight-bookings/flight-bookings.service';
import type { AdminHotelBookingRow } from '../hotel-bookings/hotel-bookings.service';
import { HotelBookingsService } from '../hotel-bookings/hotel-bookings.service';
import { HotelsService } from '../hotels/hotels.service';
import { UsersService } from '../users/users.service';
import {
  AdminBookingType,
  AuditAction,
  AuditActorRole,
} from './administration.enums';
import { AdministrationService } from './administration.service';
import { AuditService } from './audit.service';

const amount = { totalMinor: 100, currency: 'USD' };

const flight = (id: string, createdAt: string, userId = 'u1'): AdminFlightBookingRow => ({
  id,
  userId,
  reference: `F${id}`,
  airlines: [{ id: 'a1', name: 'Sky Air' }],
  travelStart: new Date('2026-11-10T08:00:00Z'),
  travelEnd: new Date('2026-11-10T13:00:00Z'),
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
  const hotelsService = { findNamesByIds: jest.fn() };
  const usersService = { findSummariesByIds: jest.fn() };
  const auditService = { list: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    usersService.findSummariesByIds.mockResolvedValue(
      new Map([
        ['u1', { name: 'Jane', email: 'jane@example.com' }],
        ['u2', { name: 'Mark', email: 'mark@example.com' }],
      ]),
    );
    hotelsService.findNamesByIds.mockResolvedValue(new Map([['h1', 'Nile Palace']]));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdministrationService,
        { provide: FlightBookingsService, useValue: flightBookingsService },
        { provide: HotelBookingsService, useValue: hotelBookingsService },
        { provide: HotelsService, useValue: hotelsService },
        { provide: UsersService, useValue: usersService },
        { provide: AuditService, useValue: auditService },
      ],
    }).compile();

    service = module.get(AdministrationService);
  });

  describe('listBookings (ACC-17)', () => {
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

  describe('listAuditLogs (GEN-07)', () => {
    const createdAt = new Date('2026-11-07T10:00:00Z');
    const record = (
      id: string,
      actorUserId: string | null,
      actorRole: AuditActorRole,
    ) => ({
      id,
      actorUserId,
      actorRole,
      action: AuditAction.ADMIN_PASSWORD_RESET,
      targetType: 'USER',
      targetId: 't1',
      metadata: { targetRole: 'TRAVELER' },
      ip: '127.0.0.1',
      createdAt,
    });

    it('adds actor names, keeps the stored role and passes the page through', async () => {
      auditService.list.mockResolvedValue({
        items: [
          record('e1', 'u1', AuditActorRole.ADMIN),
          record('e2', null, AuditActorRole.SYSTEM),
          record('e3', 'gone', AuditActorRole.ADMIN),
        ],
        page: 2,
        limit: 10,
        total: 13,
      });
      const input = {
        page: 2,
        limit: 10,
        action: AuditAction.ADMIN_PASSWORD_RESET,
      };

      const result = await service.listAuditLogs(input);

      expect(auditService.list).toHaveBeenCalledWith(input);
      expect(usersService.findSummariesByIds).toHaveBeenCalledWith([
        'u1',
        'gone',
      ]);
      expect(result).toEqual({
        items: [
          {
            id: 'e1',
            actor: {
              id: 'u1',
              role: AuditActorRole.ADMIN,
              name: 'Jane',
              email: 'jane@example.com',
            },
            action: AuditAction.ADMIN_PASSWORD_RESET,
            targetType: 'USER',
            targetId: 't1',
            metadata: { targetRole: 'TRAVELER' },
            ip: '127.0.0.1',
            createdAt,
          },
          expect.objectContaining({
            id: 'e2',
            actor: {
              id: null,
              role: AuditActorRole.SYSTEM,
              name: null,
              email: null,
            },
          }),
          expect.objectContaining({
            id: 'e3',
            actor: {
              id: 'gone',
              role: AuditActorRole.ADMIN,
              name: null,
              email: null,
            },
          }),
        ],
        page: 2,
        limit: 10,
        total: 13,
      });
    });

    it('skips the user lookup when no entry has an actor', async () => {
      auditService.list.mockResolvedValue({
        items: [],
        page: 1,
        limit: 10,
        total: 0,
      });

      await expect(
        service.listAuditLogs({ page: 1, limit: 10 }),
      ).resolves.toEqual({
        items: [],
        page: 1,
        limit: 10,
        total: 0,
      });
      expect(usersService.findSummariesByIds).not.toHaveBeenCalled();
    });
  });
});
