import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { Role } from '../../common/enums/shared.enums';
import { AuthService } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import { AccountStatus } from '../users/users.enums';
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
  };
  const notificationsService = { notify: jest.fn() };
  const auditService = { record: jest.fn() };
  const usersService = { listAccounts: jest.fn() };
  const admin = { id: new Types.ObjectId().toString(), role: Role.ADMIN, sessionId: 's' };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminAccountsController],
      providers: [
        { provide: AuthService, useValue: authService },
        { provide: AuditService, useValue: auditService },
        { provide: UsersService, useValue: usersService },
        { provide: NotificationsService, useValue: notificationsService },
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
    expect(auditService.record).toHaveBeenCalledWith({
      actorUserId: admin.id,
      actorRole: AuditActorRole.ADMIN,
      action: AuditAction.ADMIN_PASSWORD_RESET,
      targetType: 'USER',
      targetId: userId,
      metadata: { targetRole: Role.TRAVELER },
      ip: '10.0.0.1',
    });
    expect(JSON.stringify(auditService.record.mock.calls)).not.toContain('TempPass2345abcd');
  });

  it('does not audit a reset that failed', async () => {
    authService.adminResetPassword.mockRejectedValue(new NotFoundException());

    await expect(
      controller.resetPassword('x', admin, { ip: '10.0.0.1' } as never, { setHeader: jest.fn() } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(auditService.record).not.toHaveBeenCalled();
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

      expect(authService.adminSuspend).toHaveBeenCalledWith(userId.toString());
      expect(auditService.record).toHaveBeenCalledWith({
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
      });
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

      expect(auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.ACCOUNT_REACTIVATED,
          metadata: {
            targetRole: Role.TRAVELER,
            before: AccountStatus.SUSPENDED,
            after: AccountStatus.ACTIVE,
          },
        }),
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

      await controller.suspend(userId.toString(), {}, admin, req);

      expect(order).toEqual(['audit', 'notify']);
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
});
