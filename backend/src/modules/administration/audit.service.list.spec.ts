import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { AuditAction, AuditActorRole } from './administration.enums';
import { AuditService } from './audit.service';
import { AuditLog } from './schemas/audit-log.schema';

// GEN-07: AuditService.list, the read side of the audit log.
describe('AuditService.list (GEN-07)', () => {
  let service: AuditService;
  const query = {
    sort: jest.fn(),
    skip: jest.fn(),
    limit: jest.fn(),
    lean: jest.fn(),
    exec: jest.fn(),
  };
  const model = {
    find: jest.fn(),
    countDocuments: jest.fn(),
    create: jest.fn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    model.find.mockReturnValue(query);
    query.sort.mockReturnValue(query);
    query.skip.mockReturnValue(query);
    query.limit.mockReturnValue(query);
    query.lean.mockReturnValue(query);
    query.exec.mockResolvedValue([]);
    model.countDocuments.mockReturnValue({
      exec: jest.fn().mockResolvedValue(0),
    });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuditService,
        { provide: getModelToken(AuditLog.name), useValue: model },
      ],
    }).compile();
    service = module.get(AuditService);
  });

  it('lists everything newest first, one page at a time', async () => {
    await service.list({ page: 3, limit: 20 });

    expect(model.find).toHaveBeenCalledWith({});
    expect(model.countDocuments).toHaveBeenCalledWith({});
    expect(query.sort).toHaveBeenCalledWith({ createdAt: -1, _id: -1 });
    expect(query.skip).toHaveBeenCalledWith(40);
    expect(query.limit).toHaveBeenCalledWith(20);
  });

  it('builds one filter from every option, with ObjectIds and inclusive days', async () => {
    const actorUserId = new Types.ObjectId();
    const targetId = new Types.ObjectId();

    await service.list({
      page: 1,
      limit: 10,
      action: AuditAction.ACCOUNT_SUSPENDED,
      actorUserId: actorUserId.toString(),
      targetType: 'USER',
      targetId: targetId.toString(),
      from: '2026-11-01',
      to: '2026-11-03',
    });

    const expected = {
      action: AuditAction.ACCOUNT_SUSPENDED,
      actorUserId,
      targetType: 'USER',
      targetId,
      createdAt: {
        $gte: new Date('2026-11-01T00:00:00.000Z'),
        // The whole of 3 November is included.
        $lt: new Date('2026-11-04T00:00:00.000Z'),
      },
    };
    expect(model.find).toHaveBeenCalledWith(expected);
    expect(model.countDocuments).toHaveBeenCalledWith(expected);
  });

  it('accepts an open-ended range on either side', async () => {
    await service.list({ page: 1, limit: 10, from: '2026-11-01' });
    expect(model.find).toHaveBeenLastCalledWith({
      createdAt: { $gte: new Date('2026-11-01T00:00:00.000Z') },
    });

    await service.list({ page: 1, limit: 10, to: '2026-12-31' });
    expect(model.find).toHaveBeenLastCalledWith({
      createdAt: { $lt: new Date('2027-01-01T00:00:00.000Z') },
    });
  });

  it('returns ids as strings and missing fields as null', async () => {
    const id = new Types.ObjectId();
    const actor = new Types.ObjectId();
    const target = new Types.ObjectId();
    const at = new Date('2026-11-10T09:00:00.000Z');
    query.exec.mockResolvedValue([
      {
        _id: id,
        actorUserId: actor,
        actorRole: AuditActorRole.ADMIN,
        action: AuditAction.CONTENT_HIDDEN,
        targetType: 'COMMENT',
        targetId: target,
        metadata: { excerpt: 'x' },
        ip: '10.0.0.1',
        createdAt: at,
      },
      {
        _id: id,
        actorUserId: null,
        actorRole: AuditActorRole.SYSTEM,
        action: AuditAction.REPORT_RESOLVED,
        targetType: 'CONTENT_REPORT',
        targetId: null,
        createdAt: at,
      },
    ]);
    model.countDocuments.mockReturnValue({
      exec: jest.fn().mockResolvedValue(12),
    });

    const page = await service.list({ page: 2, limit: 10 });

    expect(page).toEqual({
      items: [
        {
          id: id.toString(),
          actorUserId: actor.toString(),
          actorRole: AuditActorRole.ADMIN,
          action: AuditAction.CONTENT_HIDDEN,
          targetType: 'COMMENT',
          targetId: target.toString(),
          metadata: { excerpt: 'x' },
          ip: '10.0.0.1',
          createdAt: at,
        },
        {
          id: id.toString(),
          actorUserId: null,
          actorRole: AuditActorRole.SYSTEM,
          action: AuditAction.REPORT_RESOLVED,
          targetType: 'CONTENT_REPORT',
          targetId: null,
          metadata: null,
          ip: null,
          createdAt: at,
        },
      ],
      page: 2,
      limit: 10,
      total: 12,
    });
  });

  it('never writes', async () => {
    await service.list({ page: 1, limit: 10 });
    expect(model.create).not.toHaveBeenCalled();
  });
});
