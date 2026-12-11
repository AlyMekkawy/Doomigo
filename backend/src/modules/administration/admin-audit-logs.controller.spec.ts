import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { UsersService } from '../users/users.service';
import { AdminAuditLogsController } from './admin-audit-logs.controller';
import { AuditAction, AuditActorRole } from './administration.enums';
import { AuditService } from './audit.service';
import { FlightsService } from '../flights/flights.service';
import { HotelsService } from '../hotels/hotels.service';
import { ContentReportsService } from './content-reports.service';
import type { AuditLogRecord } from './audit.service';

// GEN-07: the admin audit log route adds the actor's name and email to each entry.
describe('AdminAuditLogsController (GEN-07)', () => {
  let controller: AdminAuditLogsController;
  const auditService = { list: jest.fn(), record: jest.fn() };
  const usersService = { findSummariesByIds: jest.fn() };
  const flightsService = { findNamesByIds: jest.fn() };
  const hotelsService = { findNamesByIds: jest.fn() };
  const reportsService = { findExcerptsByIds: jest.fn() };

  const at = new Date('2026-11-10T09:00:00.000Z');
  const record = (fields: Partial<AuditLogRecord>): AuditLogRecord => ({
    id: new Types.ObjectId().toString(),
    actorUserId: null,
    actorRole: AuditActorRole.ADMIN,
    action: AuditAction.ACCOUNT_SUSPENDED,
    targetType: 'USER',
    targetId: new Types.ObjectId().toString(),
    metadata: { before: 'ACTIVE', after: 'SUSPENDED' },
    ip: '10.0.0.1',
    createdAt: at,
    ...fields,
  });

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminAuditLogsController],
      providers: [
        { provide: AuditService, useValue: auditService },
        { provide: UsersService, useValue: usersService },
        { provide: FlightsService, useValue: flightsService },
        { provide: HotelsService, useValue: hotelsService },
        { provide: ContentReportsService, useValue: reportsService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = module.get(AdminAuditLogsController);
  });

  it('adds the actor name and email with one lookup per page', async () => {
    const admin = new Types.ObjectId().toString();
    const gone = new Types.ObjectId().toString();
    const known = record({ actorUserId: admin });
    const twice = record({ actorUserId: admin });
    const missing = record({ actorUserId: gone });
    const system = record({
      actorRole: AuditActorRole.SYSTEM,
      action: AuditAction.REPORT_RESOLVED,
      targetType: 'CONTENT_REPORT',
      metadata: null,
      ip: null,
    });
    auditService.list.mockResolvedValue({
      items: [known, twice, missing, system],
      page: 1,
      limit: 10,
      total: 4,
    });
    usersService.findSummariesByIds.mockResolvedValue(
      new Map([
        [admin, { name: 'Ada Admin', email: 'ada@example.com' }],
        [known.targetId!, { name: 'Tom Target', email: 'tom@example.com' }],
      ]),
    );
    reportsService.findExcerptsByIds.mockResolvedValue(
      new Map([[system.targetId!, 'Reported words']]),
    );
    const query = { page: 1, limit: 10 };

    const page = await controller.list(query as never);

    expect(auditService.list).toHaveBeenCalledWith(query);
    expect(usersService.findSummariesByIds).toHaveBeenCalledTimes(1);
    expect(usersService.findSummariesByIds).toHaveBeenCalledWith([
      admin,
      admin,
      gone,
      known.targetId,
      twice.targetId,
      missing.targetId,
    ]);
    // The account's name, an unknown account, and a report named by what it was about.
    expect(page.items.map((item) => item.targetName)).toEqual([
      'Tom Target',
      null,
      null,
      'Reported words',
    ]);
    expect(page).toEqual({
      items: [
        {
          id: known.id,
          actor: {
            id: admin,
            role: AuditActorRole.ADMIN,
            name: 'Ada Admin',
            email: 'ada@example.com',
          },
          action: AuditAction.ACCOUNT_SUSPENDED,
          targetType: 'USER',
          targetId: known.targetId,
          targetName: 'Tom Target',
          metadata: { before: 'ACTIVE', after: 'SUSPENDED' },
          ip: '10.0.0.1',
          createdAt: at,
        },
        expect.objectContaining({
          id: twice.id,
          actor: expect.objectContaining({ name: 'Ada Admin' }),
        }),
        expect.objectContaining({
          id: missing.id,
          actor: {
            id: gone,
            role: AuditActorRole.ADMIN,
            name: null,
            email: null,
          },
        }),
        expect.objectContaining({
          id: system.id,
          actor: {
            id: null,
            role: AuditActorRole.SYSTEM,
            name: null,
            email: null,
          },
          metadata: null,
          ip: null,
        }),
      ],
      page: 1,
      limit: 10,
      total: 4,
    });
  });

  it('skips the user lookup when there is no actor and no account target', async () => {
    auditService.list.mockResolvedValue({
      items: [
        record({
          actorRole: AuditActorRole.SYSTEM,
          targetType: 'BLOG_POST',
          metadata: { excerpt: 'A post' },
        }),
      ],
      page: 1,
      limit: 10,
      total: 1,
    });

    const page = await controller.list({ page: 1, limit: 10 } as never);

    expect(usersService.findSummariesByIds).not.toHaveBeenCalled();
    expect(page.items[0].actor).toMatchObject({ id: null, name: null });
    expect(page.items[0].targetName).toBe('A post');
  });

  it('never records anything', async () => {
    auditService.list.mockResolvedValue({
      items: [],
      page: 1,
      limit: 10,
      total: 0,
    });
    await controller.list({ page: 1, limit: 10 } as never);
    expect(auditService.record).not.toHaveBeenCalled();
  });
});
