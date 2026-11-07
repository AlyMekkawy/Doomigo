import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { AuditAction, AuditActorRole } from './administration.enums';
import { AuditService } from './audit.service';
import { AuditLog } from './schemas/audit-log.schema';

describe('AuditService', () => {
  let service: AuditService;
  const query = {
    sort: jest.fn(),
    skip: jest.fn(),
    limit: jest.fn(),
    lean: jest.fn(),
    exec: jest.fn(),
  };
  const model = {
    create: jest.fn(),
    find: jest.fn(),
    countDocuments: jest.fn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    for (const step of ['sort', 'skip', 'limit', 'lean'] as const) {
      query[step].mockReturnValue(query);
    }
    model.find.mockReturnValue(query);
    const module: TestingModule = await Test.createTestingModule({
      providers: [AuditService, { provide: getModelToken(AuditLog.name), useValue: model }],
    }).compile();
    service = module.get(AuditService);
  });

  it('appends an entry with ObjectId references', async () => {
    const actor = new Types.ObjectId();
    const target = new Types.ObjectId();

    await service.record({
      actorUserId: actor.toString(),
      actorRole: AuditActorRole.ADMIN,
      action: AuditAction.ADMIN_PASSWORD_RESET,
      targetType: 'USER',
      targetId: target,
      metadata: { targetRole: 'TRAVELER' },
      ip: '127.0.0.1',
    });

    expect(model.create).toHaveBeenCalledWith({
      actorUserId: actor,
      actorRole: AuditActorRole.ADMIN,
      action: AuditAction.ADMIN_PASSWORD_RESET,
      targetType: 'USER',
      targetId: target,
      metadata: { targetRole: 'TRAVELER' },
      ip: '127.0.0.1',
    });
  });

  it('records system actions without an actor', async () => {
    await service.record({
      actorUserId: null,
      actorRole: AuditActorRole.SYSTEM,
      action: AuditAction.LATE_PAYMENT_AUTO_REFUND,
      targetType: 'PAYMENT',
      targetId: null,
    });

    expect(model.create).toHaveBeenCalledWith(
      expect.objectContaining({ actorUserId: null, targetId: null, ip: null }),
    );
  });

  describe('list (GEN-07)', () => {
    const actor = new Types.ObjectId();
    const target = new Types.ObjectId();
    const createdAt = new Date('2026-11-07T10:00:00Z');

    const stored = (overrides: Record<string, unknown> = {}) => ({
      _id: new Types.ObjectId(),
      actorUserId: actor,
      actorRole: AuditActorRole.ADMIN,
      action: AuditAction.ADMIN_PASSWORD_RESET,
      targetType: 'USER',
      targetId: target,
      metadata: { targetRole: 'TRAVELER' },
      ip: '127.0.0.1',
      createdAt,
      ...overrides,
    });

    const mockPage = (rows: unknown[], total: number) => {
      query.exec.mockResolvedValue(rows);
      model.countDocuments.mockReturnValue({
        exec: jest.fn().mockResolvedValue(total),
      });
    };

    it('returns the newest entries first with page math and the total', async () => {
      const row = stored();
      mockPage([row], 31);

      const result = await service.list({ page: 3, limit: 10 });

      expect(model.find).toHaveBeenCalledWith({});
      expect(model.countDocuments).toHaveBeenCalledWith({});
      expect(query.sort).toHaveBeenCalledWith({ createdAt: -1, _id: -1 });
      expect(query.skip).toHaveBeenCalledWith(20);
      expect(query.limit).toHaveBeenCalledWith(10);
      expect(result).toEqual({
        items: [
          {
            id: row._id.toString(),
            actorUserId: actor.toString(),
            actorRole: AuditActorRole.ADMIN,
            action: AuditAction.ADMIN_PASSWORD_RESET,
            targetType: 'USER',
            targetId: target.toString(),
            metadata: { targetRole: 'TRAVELER' },
            ip: '127.0.0.1',
            createdAt,
          },
        ],
        page: 3,
        limit: 10,
        total: 31,
      });
    });

    it('builds one filter from every option, with inclusive UTC days', async () => {
      mockPage([], 0);

      await service.list({
        page: 1,
        limit: 10,
        action: AuditAction.ACCOUNT_SUSPENDED,
        actorUserId: actor.toString(),
        targetType: 'USER',
        targetId: target.toString(),
        from: '2026-11-01',
        to: '2026-11-07',
      });

      const expected = {
        action: AuditAction.ACCOUNT_SUSPENDED,
        actorUserId: actor,
        targetType: 'USER',
        targetId: target,
        createdAt: {
          $gte: new Date('2026-11-01T00:00:00.000Z'),
          $lt: new Date('2026-11-08T00:00:00.000Z'),
        },
      };
      expect(model.find).toHaveBeenCalledWith(expected);
      expect(model.countDocuments).toHaveBeenCalledWith(expected);
    });

    it.each([
      [{ from: '2026-11-01' }, { $gte: new Date('2026-11-01T00:00:00.000Z') }],
      [{ to: '2026-11-07' }, { $lt: new Date('2026-11-08T00:00:00.000Z') }],
    ])('supports an open-ended range %j', async (range, createdAtFilter) => {
      mockPage([], 0);
      await service.list({ page: 1, limit: 10, ...range });
      expect(model.find).toHaveBeenCalledWith({ createdAt: createdAtFilter });
    });

    it('maps SYSTEM entries without an actor, target, metadata or ip to nulls', async () => {
      mockPage(
        [
          stored({
            actorUserId: null,
            actorRole: AuditActorRole.SYSTEM,
            targetId: null,
            metadata: undefined,
            ip: null,
          }),
        ],
        1,
      );

      const { items } = await service.list({ page: 1, limit: 10 });

      expect(items[0]).toMatchObject({
        actorUserId: null,
        actorRole: AuditActorRole.SYSTEM,
        targetId: null,
        metadata: null,
        ip: null,
      });
    });
  });
});
