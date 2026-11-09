import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { AuditAction, AuditActorRole } from './administration.enums';
import { AuditService } from './audit.service';
import { AuditLog } from './schemas/audit-log.schema';

describe('AuditService', () => {
  let service: AuditService;
  const model = { create: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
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

    expect(model.create).toHaveBeenCalledWith(
      [
        {
          actorUserId: actor,
          actorRole: AuditActorRole.ADMIN,
          action: AuditAction.ADMIN_PASSWORD_RESET,
          targetType: 'USER',
          targetId: target,
          metadata: { targetRole: 'TRAVELER' },
          ip: '127.0.0.1',
        },
      ],
      { session: undefined },
    );
  });

  it("writes inside the caller's transaction when given one (GEN-07)", async () => {
    const session = { id: 'txn' };

    await service.record(
      {
        actorUserId: null,
        actorRole: AuditActorRole.SYSTEM,
        action: AuditAction.LATE_PAYMENT_AUTO_REFUND,
        targetType: 'PAYMENT',
        targetId: null,
      },
      session as never,
    );

    expect(model.create).toHaveBeenCalledWith(expect.any(Array), { session });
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
      [expect.objectContaining({ actorUserId: null, targetId: null, ip: null })],
      { session: undefined },
    );
  });
});
