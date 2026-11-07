import { Test, TestingModule } from '@nestjs/testing';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AdminAuditLogsController } from './admin-audit-logs.controller';
import { AuditAction } from './administration.enums';
import { AdministrationService } from './administration.service';

describe('AdminAuditLogsController', () => {
  let controller: AdminAuditLogsController;
  const administrationService = { listAuditLogs: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminAuditLogsController],
      providers: [
        { provide: AdministrationService, useValue: administrationService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(AdminAuditLogsController);
  });

  it('lists audit entries through AdministrationService and returns the page as is (GEN-07)', async () => {
    const page = { items: [], page: 1, limit: 10, total: 0 };
    administrationService.listAuditLogs.mockResolvedValue(page);
    const query = {
      page: 1,
      limit: 10,
      action: AuditAction.ADMIN_PASSWORD_RESET,
      targetType: 'USER',
      from: '2026-11-01',
      to: '2026-11-30',
    };

    await expect(controller.listAuditLogs(query)).resolves.toBe(page);
    expect(administrationService.listAuditLogs).toHaveBeenCalledWith(query);
  });
});
