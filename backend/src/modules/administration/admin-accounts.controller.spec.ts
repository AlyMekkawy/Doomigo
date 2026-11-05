import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { Role } from '../../common/enums/shared.enums';
import { AuthService } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { UsersService } from '../users/users.service';
import { AdminAccountsController } from './admin-accounts.controller';
import { AuditAction, AuditActorRole } from './administration.enums';
import { AuditService } from './audit.service';

describe('AdminAccountsController', () => {
  let controller: AdminAccountsController;
  const authService = { adminResetPassword: jest.fn() };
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
});
