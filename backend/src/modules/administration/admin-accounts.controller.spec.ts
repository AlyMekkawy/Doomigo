import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { MailService } from '../../common/mail/mail.service';
import { Role } from '../../common/enums/shared.enums';
import { AuthService } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { FlightsService } from '../flights/flights.service';
import { HotelsService } from '../hotels/hotels.service';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import { AccountStatus, ProviderType } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { AdminAccountsController } from './admin-accounts.controller';
import { AuditAction, AuditActorRole } from './administration.enums';
import { AuditService } from './audit.service';

describe('AdminAccountsController', () => {
  let controller: AdminAccountsController;
  const authService = {
    adminResetPassword: jest.fn(),
    adminSuspend: jest.fn(),
    adminReactivate: jest.fn(),
    adminCreateModerator: jest.fn(),
  };
  const flightsService = { claimActiveAirline: jest.fn() };
  const hotelsService = { claimActiveHotel: jest.fn() };
  const mailService = { send: jest.fn(), appUrl: 'http://app.test' };
  const notificationsService = { notify: jest.fn() };
  const auditService = { record: jest.fn() };
  const usersService = { listAccounts: jest.fn() };
  const admin = { id: new Types.ObjectId().toString(), role: Role.ADMIN, sessionId: 's' };
  // GEN-07: the change and its audit entry share this transaction.
  const session = {
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    abortTransaction: jest.fn(),
    inTransaction: jest.fn(),
    endSession: jest.fn(),
  };
  const connection = { startSession: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    connection.startSession.mockResolvedValue(session);
    session.inTransaction.mockReturnValue(true);
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminAccountsController],
      providers: [
        { provide: AuthService, useValue: authService },
        { provide: AuditService, useValue: auditService },
        { provide: UsersService, useValue: usersService },
        { provide: NotificationsService, useValue: notificationsService },
        { provide: getConnectionToken(), useValue: connection },
        { provide: FlightsService, useValue: flightsService },
        { provide: HotelsService, useValue: hotelsService },
        { provide: MailService, useValue: mailService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(AdminAccountsController);
  });

  it('returns the temporary password once, uncached, and audits without it', async () => {
    const userId = new Types.ObjectId();
    authService.adminResetPassword.mockResolvedValue({
      userId,
      targetRole: Role.TRAVELER,
      temporaryPassword: 'TempPass2345abcd',
    });
    const res = { setHeader: jest.fn() };

    const body = await controller.resetPassword(
      userId.toString(),
      admin,
      { ip: '10.0.0.1' } as never,
      res as never,
    );

    expect(body).toEqual({
      userId: userId.toString(),
      temporaryPassword: 'TempPass2345abcd',
      mustChangePassword: true,
    });
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(authService.adminResetPassword).toHaveBeenCalledWith(userId.toString(), session);
    expect(auditService.record).toHaveBeenCalledWith(
      {
        actorUserId: admin.id,
        actorRole: AuditActorRole.ADMIN,
        action: AuditAction.ADMIN_PASSWORD_RESET,
        targetType: 'USER',
        targetId: userId,
        metadata: { targetRole: Role.TRAVELER },
        ip: '10.0.0.1',
      },
      session,
    );
    expect(session.commitTransaction).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(auditService.record.mock.calls)).not.toContain('TempPass2345abcd');
  });

  it('does not audit a reset that failed', async () => {
    authService.adminResetPassword.mockRejectedValue(new NotFoundException());

    await expect(
      controller.resetPassword('x', admin, { ip: '10.0.0.1' } as never, { setHeader: jest.fn() } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(auditService.record).not.toHaveBeenCalled();
    expect(session.commitTransaction).not.toHaveBeenCalled();
  });

  it('rolls the reset back when its audit entry cannot be written (GEN-07)', async () => {
    authService.adminResetPassword.mockResolvedValue({
      userId: new Types.ObjectId(),
      targetRole: Role.TRAVELER,
      temporaryPassword: 'TempPass2345abcd',
    });
    auditService.record.mockRejectedValue(new Error('audit insert failed'));
    const res = { setHeader: jest.fn() };

    await expect(
      controller.resetPassword('x', admin, { ip: '10.0.0.1' } as never, res as never),
    ).rejects.toThrow('audit insert failed');
    expect(session.abortTransaction).toHaveBeenCalledTimes(1);
    expect(session.commitTransaction).not.toHaveBeenCalled();
    // The temporary password is never handed out for a reset that was rolled back.
    expect(res.setHeader).not.toHaveBeenCalled();
  });

  it('lists accounts through UsersService and returns the page as is (ACC-14)', async () => {
    const page = { items: [], page: 2, limit: 5, total: 7 };
    usersService.listAccounts.mockResolvedValue(page);
    const query = { page: 2, limit: 5, search: 'jane', role: Role.TRAVELER };

    await expect(controller.listAccounts(query)).resolves.toBe(page);
    expect(usersService.listAccounts).toHaveBeenCalledWith(query);
    expect(auditService.record).not.toHaveBeenCalled();
  });

  describe('suspend / reactivate (ACC-16, ACC-15)', () => {
    const userId = new Types.ObjectId();
    const req = { ip: '10.0.0.1' } as never;

    it('suspends, then audits with the reason and notifies without it', async () => {
      authService.adminSuspend.mockResolvedValue({
        userId,
        targetRole: Role.HOTEL_MODERATOR,
      });

      await expect(
        controller.suspend(
          userId.toString(),
          { reason: 'Abusive comments' },
          admin,
          req,
        ),
      ).resolves.toEqual({
        id: userId.toString(),
        status: AccountStatus.SUSPENDED,
      });

      expect(authService.adminSuspend).toHaveBeenCalledWith(userId.toString(), session);
      expect(auditService.record).toHaveBeenCalledWith(
        {
          actorUserId: admin.id,
          actorRole: AuditActorRole.ADMIN,
          action: AuditAction.ACCOUNT_SUSPENDED,
          targetType: 'USER',
          targetId: userId,
          metadata: {
            targetRole: Role.HOTEL_MODERATOR,
            before: AccountStatus.ACTIVE,
            after: AccountStatus.SUSPENDED,
            reason: 'Abusive comments',
          },
          ip: '10.0.0.1',
        },
        session,
      );
      expect(notificationsService.notify).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({ type: NotificationType.ACCOUNT_SUSPENDED }),
      );
      expect(
        JSON.stringify(notificationsService.notify.mock.calls),
      ).not.toContain('Abusive');
    });

    it('reactivates and leaves the reason out of the audit metadata when none is given', async () => {
      authService.adminReactivate.mockResolvedValue({
        userId,
        targetRole: Role.TRAVELER,
      });

      await expect(
        controller.reactivate(userId.toString(), {}, admin, req),
      ).resolves.toEqual({
        id: userId.toString(),
        status: AccountStatus.ACTIVE,
      });

      expect(authService.adminReactivate).toHaveBeenCalledWith(userId.toString(), session);
      expect(auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.ACCOUNT_REACTIVATED,
          metadata: {
            targetRole: Role.TRAVELER,
            before: AccountStatus.SUSPENDED,
            after: AccountStatus.ACTIVE,
          },
        }),
        session,
      );
      expect(notificationsService.notify).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({ type: NotificationType.ACCOUNT_REACTIVATED }),
      );
    });

    it('writes the audit entry before the notification', async () => {
      const order: string[] = [];
      authService.adminSuspend.mockResolvedValue({
        userId,
        targetRole: Role.TRAVELER,
      });
      auditService.record.mockImplementation(
        async () => void order.push('audit'),
      );
      notificationsService.notify.mockImplementation(
        async () => void order.push('notify'),
      );

      session.commitTransaction.mockImplementation(
        async () => void order.push('commit'),
      );

      await controller.suspend(userId.toString(), {}, admin, req);

      expect(order).toEqual(['audit', 'commit', 'notify']);
    });

    it('rolls the suspension back and notifies no one when the audit entry fails (GEN-07)', async () => {
      authService.adminSuspend.mockResolvedValue({ userId, targetRole: Role.TRAVELER });
      auditService.record.mockRejectedValue(new Error('audit insert failed'));

      await expect(
        controller.suspend(userId.toString(), {}, admin, req),
      ).rejects.toThrow('audit insert failed');
      expect(session.abortTransaction).toHaveBeenCalledTimes(1);
      expect(session.commitTransaction).not.toHaveBeenCalled();
      expect(notificationsService.notify).not.toHaveBeenCalled();
    });

    it('keeps a committed suspension when only the notification fails', async () => {
      authService.adminSuspend.mockResolvedValue({ userId, targetRole: Role.TRAVELER });
      notificationsService.notify.mockRejectedValue(new Error('notify failed'));
      const logged = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);

      await expect(
        controller.suspend(userId.toString(), {}, admin, req),
      ).resolves.toEqual({ id: userId.toString(), status: AccountStatus.SUSPENDED });
      expect(session.commitTransaction).toHaveBeenCalledTimes(1);
      expect(logged).toHaveBeenCalled();
      logged.mockRestore();
    });

    it.each([
      ['suspend', 'adminSuspend', new ConflictException()],
      ['suspend', 'adminSuspend', new NotFoundException()],
      ['reactivate', 'adminReactivate', new ConflictException()],
    ] as const)(
      '%s writes no audit and sends no notification when %s fails',
      async (method, authMethod, error) => {
        authService[authMethod].mockRejectedValue(error);

        await expect(
          controller[method]('x', { reason: 'r' }, admin, req),
        ).rejects.toBe(error);
        expect(auditService.record).not.toHaveBeenCalled();
        expect(notificationsService.notify).not.toHaveBeenCalled();
      },
    );
  });

  describe('createModerator (ACC-13)', () => {
    const providerId = new Types.ObjectId().toString();
    const userId = new Types.ObjectId();
    const createdAt = new Date('2026-11-09T10:00:00.000Z');
    const dto = {
      name: 'Hana Hotel',
      email: 'hana@example.com',
      role: Role.HOTEL_MODERATOR as const,
      providerId,
      temporaryPassword: 'Temp1234',
    };
    const req = { ip: '10.0.0.1' } as never;
    const created = {
      _id: userId,
      name: 'Hana Hotel',
      email: 'hana@example.com',
      role: Role.HOTEL_MODERATOR,
      status: AccountStatus.ACTIVE,
      passwordHash: 'stored-hash',
      createdAt,
    };

    it('checks the hotel, creates the account and audits it in one transaction, never exposing the password', async () => {
      hotelsService.claimActiveHotel.mockResolvedValue(true);
      authService.adminCreateModerator.mockResolvedValue(created);

      const body = await controller.createModerator(dto, admin, req);

      expect(hotelsService.claimActiveHotel).toHaveBeenCalledWith(
        providerId,
        session,
      );
      expect(flightsService.claimActiveAirline).not.toHaveBeenCalled();
      expect(authService.adminCreateModerator).toHaveBeenCalledWith(
        {
          name: 'Hana Hotel',
          email: 'hana@example.com',
          role: Role.HOTEL_MODERATOR,
          providerType: ProviderType.HOTEL,
          providerId,
          assignedBy: admin.id,
          temporaryPassword: 'Temp1234',
        },
        session,
      );
      expect(auditService.record).toHaveBeenCalledWith(
        {
          actorUserId: admin.id,
          actorRole: AuditActorRole.ADMIN,
          action: AuditAction.MODERATOR_CREATED,
          targetType: 'USER',
          targetId: userId,
          metadata: {
            targetRole: Role.HOTEL_MODERATOR,
            providerType: ProviderType.HOTEL,
            providerId,
          },
          ip: '10.0.0.1',
        },
        session,
      );
      expect(session.commitTransaction).toHaveBeenCalledTimes(1);
      expect(body).toEqual({
        id: userId.toString(),
        name: 'Hana Hotel',
        email: 'hana@example.com',
        role: Role.HOTEL_MODERATOR,
        status: AccountStatus.ACTIVE,
        provider: { type: ProviderType.HOTEL, id: providerId },
        mustChangePassword: true,
        createdAt,
      });
      const exposed = JSON.stringify([body, auditService.record.mock.calls]);
      expect(exposed).not.toContain('Temp1234');
      expect(exposed).not.toContain('stored-hash');
    });

    it('checks an airline moderator against the airlines', async () => {
      flightsService.claimActiveAirline.mockResolvedValue(true);
      authService.adminCreateModerator.mockResolvedValue({
        ...created,
        role: Role.AIRLINE_MODERATOR,
      });

      const body = await controller.createModerator(
        { ...dto, role: Role.AIRLINE_MODERATOR },
        admin,
        req,
      );

      expect(flightsService.claimActiveAirline).toHaveBeenCalledWith(
        providerId,
        session,
      );
      expect(hotelsService.claimActiveHotel).not.toHaveBeenCalled();
      expect(body.provider).toEqual({
        type: ProviderType.AIRLINE,
        id: providerId,
      });
    });

    it.each([
      [Role.HOTEL_MODERATOR, 'Hotel does not exist'],
      [Role.AIRLINE_MODERATOR, 'Airline does not exist'],
    ] as const)(
      'rejects a missing, inactive or wrong-type provider for %s with 400 and creates nothing',
      async (role, message) => {
        hotelsService.claimActiveHotel.mockResolvedValue(false);
        flightsService.claimActiveAirline.mockResolvedValue(false);

        const error = (await controller
          .createModerator({ ...dto, role }, admin, req)
          .catch((caught: unknown) => caught)) as BadRequestException;

        expect(error).toBeInstanceOf(BadRequestException);
        expect(error.getResponse()).toEqual({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          message: 'Validation failed',
          details: { providerId: [message] },
        });
        expect(session.abortTransaction).toHaveBeenCalledTimes(1);
        expect(session.commitTransaction).not.toHaveBeenCalled();
        expect(authService.adminCreateModerator).not.toHaveBeenCalled();
        expect(auditService.record).not.toHaveBeenCalled();
      },
    );

    it('does not audit an account that could not be created (e.g. email taken)', async () => {
      hotelsService.claimActiveHotel.mockResolvedValue(true);
      authService.adminCreateModerator.mockRejectedValue(
        new ConflictException({ code: 'EMAIL_TAKEN' }),
      );

      await expect(
        controller.createModerator(dto, admin, req),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(auditService.record).not.toHaveBeenCalled();
      expect(session.commitTransaction).not.toHaveBeenCalled();
    });

    it('rolls the account back when its audit entry cannot be written (GEN-07)', async () => {
      hotelsService.claimActiveHotel.mockResolvedValue(true);
      authService.adminCreateModerator.mockResolvedValue(created);
      auditService.record.mockRejectedValue(new Error('audit insert failed'));

      await expect(controller.createModerator(dto, admin, req)).rejects.toThrow(
        'audit insert failed',
      );
      expect(session.abortTransaction).toHaveBeenCalledTimes(1);
      expect(session.commitTransaction).not.toHaveBeenCalled();
    });
  });

  // PR #168 review: the provider check must be part of the creation transaction.
  describe('createModerator provider claim inside the transaction (ACC-13)', () => {
    const providerId = new Types.ObjectId().toString();
    const dto = {
      name: 'Hana Hotel',
      email: 'hana@example.com',
      role: Role.HOTEL_MODERATOR as const,
      providerId,
      temporaryPassword: 'Temp1234',
    };
    const req = { ip: '10.0.0.1' } as never;

    it('claims the provider with the transaction session, after the transaction starts and before the account is created', async () => {
      hotelsService.claimActiveHotel.mockResolvedValue(true);
      authService.adminCreateModerator.mockResolvedValue({
        _id: new Types.ObjectId(),
        name: 'Hana Hotel',
        email: 'hana@example.com',
        role: Role.HOTEL_MODERATOR,
        status: AccountStatus.ACTIVE,
        createdAt: new Date(),
      });

      await controller.createModerator(dto, admin, req);

      expect(hotelsService.claimActiveHotel).toHaveBeenCalledWith(
        providerId,
        session,
      );
      const [started] = session.startTransaction.mock.invocationCallOrder;
      const [claimed] = hotelsService.claimActiveHotel.mock.invocationCallOrder;
      const [createdAt] =
        authService.adminCreateModerator.mock.invocationCallOrder;
      expect(started).toBeLessThan(claimed);
      expect(claimed).toBeLessThan(createdAt);
    });

    it('aborts the transaction and creates nothing when the claim matches no active provider', async () => {
      hotelsService.claimActiveHotel.mockResolvedValue(false);

      const error = (await controller
        .createModerator(dto, admin, req)
        .catch((caught: unknown) => caught)) as BadRequestException;

      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.getResponse()).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { providerId: ['Hotel does not exist'] },
      });
      expect(session.abortTransaction).toHaveBeenCalledTimes(1);
      expect(session.commitTransaction).not.toHaveBeenCalled();
      expect(authService.adminCreateModerator).not.toHaveBeenCalled();
      expect(auditService.record).not.toHaveBeenCalled();
    });
  });

  // GEN-01-b: the moderator invitation email (a login link, never the password).
  describe('createModerator invitation email (ACC-13)', () => {
    const TEMP = 'Temp1234secret';
    const providerId = new Types.ObjectId().toString();
    const userId = new Types.ObjectId();
    const dto = {
      name: 'Hana <Hotel>',
      email: 'hana@example.com',
      role: Role.HOTEL_MODERATOR as const,
      providerId,
      temporaryPassword: TEMP,
    };
    const req = { ip: '10.0.0.1' } as never;
    const created = {
      _id: userId,
      name: 'Hana <Hotel>',
      email: 'hana@example.com',
      role: Role.HOTEL_MODERATOR,
      status: AccountStatus.ACTIVE,
      createdAt: new Date('2026-11-10T10:00:00.000Z'),
    };
    const arrangeCreated = () => {
      hotelsService.claimActiveHotel.mockResolvedValue(true);
      authService.adminCreateModerator.mockResolvedValue(created);
    };

    it('emails the moderator once, with the login link', async () => {
      arrangeCreated();
      mailService.send.mockResolvedValue(undefined);

      await controller.createModerator(dto, admin, req);

      expect(mailService.send).toHaveBeenCalledTimes(1);
      const [mail] = mailService.send.mock.calls[0] as [
        { to: string; subject: string; text: string; html: string },
      ];
      expect(mail.to).toBe('hana@example.com');
      expect(mail.text).toContain('http://app.test/login');
      expect(mail.html).toContain('href="http://app.test/login"');
      expect(mail.html).toContain('Hana &lt;Hotel&gt;');
    });

    it('never puts the temporary password in the email (SECURITY)', async () => {
      arrangeCreated();
      mailService.send.mockResolvedValue(undefined);

      await controller.createModerator(dto, admin, req);

      const [mail] = mailService.send.mock.calls[0] as [
        { subject: string; text: string; html: string },
      ];
      for (const part of [mail.subject, mail.text, mail.html]) {
        expect(part).not.toContain(TEMP);
      }
      expect(JSON.stringify(mailService.send.mock.calls)).not.toContain(TEMP);
    });

    it('sends nothing when the provider claim fails (400)', async () => {
      hotelsService.claimActiveHotel.mockResolvedValue(false);

      await expect(
        controller.createModerator(dto, admin, req),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mailService.send).not.toHaveBeenCalled();
    });

    it('sends the email only after the transaction has committed', async () => {
      arrangeCreated();
      mailService.send.mockResolvedValue(undefined);

      await controller.createModerator(dto, admin, req);

      const [committed] = session.commitTransaction.mock.invocationCallOrder;
      const [sent] = mailService.send.mock.invocationCallOrder;
      expect(committed).toBeLessThan(sent);
    });

    it('still returns the created moderator when the email fails, logging only the id and the error', async () => {
      arrangeCreated();
      mailService.send.mockRejectedValue(new Error('SMTP down'));
      const logged = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);

      await expect(
        controller.createModerator(dto, admin, req),
      ).resolves.toMatchObject({
        id: userId.toString(),
        mustChangePassword: true,
      });
      expect(session.commitTransaction).toHaveBeenCalledTimes(1);
      expect(logged).toHaveBeenCalledTimes(1);
      expect(String(logged.mock.calls[0][0])).toContain(userId.toString());
      expect(JSON.stringify(logged.mock.calls)).not.toContain(TEMP);
      logged.mockRestore();
    });
  });
});
