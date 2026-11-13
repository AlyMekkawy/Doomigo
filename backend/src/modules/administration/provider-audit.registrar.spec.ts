import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';

import type {
  AuditRecord,
  AuditRecorder,
} from '../../common/audit/audit-recorder';
import { FlightsService } from '../flights/flights.service';
import { HotelsService } from '../hotels/hotels.service';
import { PaymentsService } from '../payments/payments.service';
import { AuditAction, AuditActorRole } from './administration.enums';
import { AuditService } from './audit.service';
import { ProviderAuditRegistrar } from './provider-audit.registrar';

// GEN-07: the registrar gives flights and hotels a recorder that writes through AuditService
// with the caller's session.
describe('ProviderAuditRegistrar (GEN-07)', () => {
  const auditService = { record: jest.fn() };
  const flightsService = { onAudit: jest.fn() };
  const hotelsService = { onAudit: jest.fn() };
  const paymentsService = { onAudit: jest.fn() };

  const registered = async (): Promise<{
    flights: AuditRecorder;
    hotels: AuditRecorder;
    payments: AuditRecorder;
  }> => {
    jest.resetAllMocks();
    auditService.record.mockResolvedValue(undefined);
    const module = await Test.createTestingModule({
      providers: [
        ProviderAuditRegistrar,
        { provide: AuditService, useValue: auditService },
        { provide: FlightsService, useValue: flightsService },
        { provide: HotelsService, useValue: hotelsService },
        { provide: PaymentsService, useValue: paymentsService },
      ],
    }).compile();
    module.get(ProviderAuditRegistrar);
    return {
      flights: flightsService.onAudit.mock.calls[0][0] as AuditRecorder,
      hotels: hotelsService.onAudit.mock.calls[0][0] as AuditRecorder,
      payments: paymentsService.onAudit.mock.calls[0][0] as AuditRecorder,
    };
  };

  const entry = (fields: Partial<AuditRecord> = {}): AuditRecord => ({
    actorUserId: new Types.ObjectId().toString(),
    actorRole: 'ADMIN',
    action: 'PROVIDER_CREATED',
    targetType: 'HOTEL',
    targetId: new Types.ObjectId(),
    metadata: { name: 'Nile Palace', cityId: 'cairo' },
    ip: '10.0.0.1',
    ...fields,
  });

  it('registers one recorder on every service when the app starts', async () => {
    const { flights, hotels, payments } = await registered();

    expect(flightsService.onAudit).toHaveBeenCalledTimes(1);
    expect(hotelsService.onAudit).toHaveBeenCalledTimes(1);
    expect(paymentsService.onAudit).toHaveBeenCalledTimes(1);
    expect(flights).toBe(hotels);
    expect(payments).toBe(hotels);
  });

  it('writes the entry through AuditService with the same session', async () => {
    const { hotels } = await registered();
    const session = { id: 'txn' } as never;
    const record = entry();

    await hotels(record, session);

    expect(auditService.record).toHaveBeenCalledWith(
      {
        ...record,
        action: AuditAction.PROVIDER_CREATED,
        actorRole: AuditActorRole.ADMIN,
      },
      session,
    );
  });

  it.each([
    ['PROVIDER_CREATED', 'ADMIN'],
    ['PROVIDER_CREATED', 'SYSTEM'],
    ['LATE_PAYMENT_AUTO_REFUND', 'SYSTEM'],
  ] as const)('maps %s by %s onto the enums', async (action, actorRole) => {
    const { flights } = await registered();

    await flights(entry({ action, actorRole }), {} as never);

    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction[action],
        actorRole: AuditActorRole[actorRole],
      }),
      {},
    );
  });

  it('passes a failed write on, so the caller rolls its transaction back', async () => {
    const { flights } = await registered();
    auditService.record.mockRejectedValue(new Error('audit insert failed'));

    await expect(flights(entry(), {} as never)).rejects.toThrow(
      'audit insert failed',
    );
  });
});
