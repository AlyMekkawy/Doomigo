import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { Role } from '../../common/enums/shared.enums';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { FlightBookingsService } from '../flight-bookings/flight-bookings.service';
import { FlightsService } from '../flights/flights.service';
import { HotelBookingsService } from '../hotel-bookings/hotel-bookings.service';
import { HotelsService } from '../hotels/hotels.service';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import { ProviderType } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { AdminProvidersController } from './admin-providers.controller';
import { AuditAction, AuditActorRole } from './administration.enums';
import { AuditService } from './audit.service';

describe('AdminProvidersController (ACC-15)', () => {
  let controller: AdminProvidersController;
  const flightsService = { setAirlineActive: jest.fn() };
  const hotelsService = { setHotelActive: jest.fn() };
  const flightBookingsService = { findUserIdsWithUpcomingFlights: jest.fn() };
  const hotelBookingsService = { findUserIdsWithUpcomingStays: jest.fn() };
  const usersService = { findModeratorIdsByProvider: jest.fn() };
  const auditService = { record: jest.fn() };
  const notificationsService = { notifyMany: jest.fn() };
  const admin = {
    id: new Types.ObjectId().toString(),
    role: Role.ADMIN,
    sessionId: 's',
  };
  const session = {
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    abortTransaction: jest.fn(),
    inTransaction: jest.fn(),
    endSession: jest.fn(),
  };
  const connection = { startSession: jest.fn() };
  const req = { ip: '10.0.0.1' } as never;
  const id = new Types.ObjectId().toString();
  const moderators = [new Types.ObjectId()];
  const travelers = [new Types.ObjectId(), new Types.ObjectId()];

  beforeEach(async () => {
    jest.resetAllMocks();
    connection.startSession.mockResolvedValue(session);
    session.inTransaction.mockReturnValue(true);
    usersService.findModeratorIdsByProvider.mockResolvedValue(moderators);
    hotelBookingsService.findUserIdsWithUpcomingStays.mockResolvedValue(
      travelers,
    );
    flightBookingsService.findUserIdsWithUpcomingFlights.mockResolvedValue(
      travelers,
    );
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminProvidersController],
      providers: [
        { provide: FlightsService, useValue: flightsService },
        { provide: HotelsService, useValue: hotelsService },
        { provide: FlightBookingsService, useValue: flightBookingsService },
        { provide: HotelBookingsService, useValue: hotelBookingsService },
        { provide: UsersService, useValue: usersService },
        { provide: AuditService, useValue: auditService },
        { provide: NotificationsService, useValue: notificationsService },
        { provide: getConnectionToken(), useValue: connection },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(AdminProvidersController);
  });

  it('deactivates a hotel and audits it in one transaction, then notifies moderators and upcoming guests', async () => {
    hotelsService.setHotelActive.mockResolvedValue({
      outcome: 'CHANGED',
      name: 'Nile Palace',
    });

    await expect(
      controller.deactivate(
        'hotel',
        id,
        { reason: 'Fraud review' },
        admin,
        req,
      ),
    ).resolves.toEqual({ id, type: 'hotel', isActive: false });

    expect(hotelsService.setHotelActive).toHaveBeenCalledWith(
      id,
      false,
      session,
    );
    expect(auditService.record).toHaveBeenCalledWith(
      {
        actorUserId: admin.id,
        actorRole: AuditActorRole.ADMIN,
        action: AuditAction.PROVIDER_DEACTIVATED,
        targetType: ProviderType.HOTEL,
        targetId: id,
        metadata: {
          name: 'Nile Palace',
          before: true,
          after: false,
          reason: 'Fraud review',
        },
        ip: '10.0.0.1',
      },
      session,
    );
    expect(session.commitTransaction).toHaveBeenCalledTimes(1);

    expect(usersService.findModeratorIdsByProvider).toHaveBeenCalledWith(
      ProviderType.HOTEL,
      id,
    );
    expect(
      hotelBookingsService.findUserIdsWithUpcomingStays,
    ).toHaveBeenCalledWith(id, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
    const payload = { providerType: ProviderType.HOTEL, providerId: id };
    expect(notificationsService.notifyMany).toHaveBeenCalledWith(moderators, {
      type: NotificationType.PROVIDER_DEACTIVATED,
      title: 'Hotel deactivated',
      message: expect.stringContaining('Nile Palace'),
      payload,
    });
    expect(notificationsService.notifyMany).toHaveBeenCalledWith(travelers, {
      type: NotificationType.PROVIDER_DEACTIVATED,
      title: 'Hotel deactivated',
      message: expect.stringContaining('remains valid'),
      payload,
    });
    // The reason is for the audit log only.
    expect(
      JSON.stringify(notificationsService.notifyMany.mock.calls),
    ).not.toContain('Fraud review');
  });

  it('writes the audit entry before any notification', async () => {
    flightsService.setAirlineActive.mockResolvedValue({
      outcome: 'CHANGED',
      name: 'Nile Air',
    });
    const order: string[] = [];
    auditService.record.mockImplementation(() => {
      order.push('audit');
      return Promise.resolve();
    });
    notificationsService.notifyMany.mockImplementation(() => {
      order.push('notify');
      return Promise.resolve();
    });

    await controller.deactivate('airline', id, {}, admin, req);

    expect(order).toEqual(['audit', 'notify', 'notify']);
    expect(
      flightBookingsService.findUserIdsWithUpcomingFlights,
    ).toHaveBeenCalledWith(id, expect.any(Date));
  });

  it('reactivates an airline and notifies its moderators only', async () => {
    flightsService.setAirlineActive.mockResolvedValue({
      outcome: 'CHANGED',
      name: 'Nile Air',
    });

    await expect(
      controller.reactivate('airline', id, {}, admin, req),
    ).resolves.toEqual({ id, type: 'airline', isActive: true });

    expect(flightsService.setAirlineActive).toHaveBeenCalledWith(
      id,
      true,
      session,
    );
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.PROVIDER_REACTIVATED,
        targetType: ProviderType.AIRLINE,
        metadata: { name: 'Nile Air', before: false, after: true },
      }),
      session,
    );
    expect(notificationsService.notifyMany).toHaveBeenCalledTimes(1);
    expect(notificationsService.notifyMany).toHaveBeenCalledWith(moderators, {
      type: NotificationType.PROVIDER_REACTIVATED,
      title: 'Airline reactivated',
      message: expect.stringContaining('Nile Air'),
      payload: { providerType: ProviderType.AIRLINE, providerId: id },
    });
    expect(
      flightBookingsService.findUserIdsWithUpcomingFlights,
    ).not.toHaveBeenCalled();
  });

  it.each(['boat', 'Hotel', 'AIRLINE', '__proto__', 'constructor'])(
    'returns 404 for the path type %s without touching anything',
    async (type) => {
      await expect(
        controller.deactivate(type, id, {}, admin, req),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(connection.startSession).not.toHaveBeenCalled();
      expect(hotelsService.setHotelActive).not.toHaveBeenCalled();
      expect(flightsService.setAirlineActive).not.toHaveBeenCalled();
    },
  );

  it('returns 404 for an unknown provider, with no audit entry or notification', async () => {
    hotelsService.setHotelActive.mockResolvedValue({ outcome: 'NOT_FOUND' });

    await expect(
      controller.deactivate('hotel', id, {}, admin, req),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(auditService.record).not.toHaveBeenCalled();
    expect(notificationsService.notifyMany).not.toHaveBeenCalled();
  });

  it('returns 409 INVALID_STATE_TRANSITION for a repeat, with no audit entry or notification', async () => {
    hotelsService.setHotelActive.mockResolvedValue({
      outcome: 'INVALID_STATE',
    });

    const error = (await controller
      .deactivate('hotel', id, {}, admin, req)
      .catch((caught: unknown) => caught)) as ConflictException;

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toEqual({
      statusCode: 409,
      code: 'INVALID_STATE_TRANSITION',
      message: 'Provider is already deactivated',
    });
    expect(auditService.record).not.toHaveBeenCalled();
    expect(notificationsService.notifyMany).not.toHaveBeenCalled();
  });

  it('rolls the change back and notifies no one when the audit entry fails (GEN-07)', async () => {
    hotelsService.setHotelActive.mockResolvedValue({
      outcome: 'CHANGED',
      name: 'Nile Palace',
    });
    auditService.record.mockRejectedValue(new Error('audit insert failed'));

    await expect(
      controller.deactivate('hotel', id, {}, admin, req),
    ).rejects.toThrow('audit insert failed');
    expect(session.abortTransaction).toHaveBeenCalledTimes(1);
    expect(session.commitTransaction).not.toHaveBeenCalled();
    expect(notificationsService.notifyMany).not.toHaveBeenCalled();
  });

  it('keeps a committed change when only the notifications fail', async () => {
    hotelsService.setHotelActive.mockResolvedValue({
      outcome: 'CHANGED',
      name: 'Nile Palace',
    });
    notificationsService.notifyMany.mockRejectedValue(
      new Error('insert failed'),
    );
    const logged = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    await expect(
      controller.deactivate('hotel', id, {}, admin, req),
    ).resolves.toEqual({ id, type: 'hotel', isActive: false });
    expect(session.commitTransaction).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });
});
