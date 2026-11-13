import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import type { AuditRecord } from '../../common/audit/audit-recorder';
import { StorageService } from '../../common/media/storage.service';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { UsersService } from '../users/users.service';
import { FlightsService } from './flights.service';
import { Airline } from './schemas/airline.schema';
import { Flight } from './schemas/flight.schema';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32, 1),
]);
const at = new Date('2026-11-01T00:00:00.000Z');

// A Mongoose query: every chained call returns the query, exec() resolves to `result`.
const query = (result: unknown) => {
  const chain: Record<string, jest.Mock> = {};
  for (const method of ['select', 'session', 'lean']) {
    chain[method] = jest.fn(() => chain);
  }
  chain.exec = jest.fn().mockResolvedValue(result);
  return chain;
};

// GEN-07: airline creation and FLT-05 schedule changes write their audit entry through the
// registered recorder, in the action's transaction. Without a recorder nothing changes.
describe('FlightsService audit entries (GEN-07)', () => {
  let service: FlightsService;

  const session = {
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    abortTransaction: jest.fn(),
    endSession: jest.fn(),
    inTransaction: jest.fn(),
  };
  const connection = { startSession: jest.fn() };
  const airlineModel = {
    create: jest.fn(),
    exists: jest.fn(),
    db: connection,
  };
  const flightModel = {
    findById: jest.fn(),
    findOneAndUpdate: jest.fn(),
    exists: jest.fn(),
    db: connection,
  };
  const usersService = { findAssignedProviderId: jest.fn() };
  const storageService = { save: jest.fn(), delete: jest.fn() };
  const referenceDataService = {
    validateAirportsExist: jest.fn(),
    findAirportTimeZones: jest.fn(),
  };
  const recorder = jest.fn();

  const airlineId = new Types.ObjectId();
  const admin = { id: new Types.ObjectId().toString(), ip: '10.0.0.1' };

  beforeEach(async () => {
    jest.resetAllMocks();
    connection.startSession.mockResolvedValue(session);
    session.inTransaction.mockReturnValue(true);
    recorder.mockResolvedValue(undefined);
    storageService.save.mockResolvedValue({
      url: '/uploads/logo.png',
      storageKey: 'logo.png',
    });
    storageService.delete.mockResolvedValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightsService,
        { provide: getModelToken(Airline.name), useValue: airlineModel },
        { provide: getModelToken(Flight.name), useValue: flightModel },
        { provide: UsersService, useValue: usersService },
        { provide: StorageService, useValue: storageService },
        { provide: ReferenceDataService, useValue: referenceDataService },
      ],
    }).compile();
    service = module.get(FlightsService);
  });

  describe('createAirline', () => {
    const dto = { name: 'EgyptAir', code: 'MS', description: 'Flag carrier' };
    const created = (doc: Record<string, unknown>) => ({
      _id: airlineId,
      ...doc,
      isActive: true,
      createdAt: at,
      updatedAt: at,
    });

    beforeEach(() => {
      airlineModel.exists.mockReturnValue(query(null));
      airlineModel.create.mockImplementation(
        (docs: Record<string, unknown> | Record<string, unknown>[]) =>
          Promise.resolve(
            Array.isArray(docs) ? docs.map(created) : created(docs),
          ),
      );
    });

    it('without a recorder, inserts exactly as before: one document, no transaction', async () => {
      await service.createAirline(dto, undefined, admin);

      expect(airlineModel.create).toHaveBeenCalledWith({ ...dto, logo: null });
      expect(connection.startSession).not.toHaveBeenCalled();
    });

    it('inserts the airline and writes PROVIDER_CREATED in the same transaction', async () => {
      service.onAudit(recorder);

      const airline = await service.createAirline(dto, undefined, admin);

      expect(airline).toMatchObject({ id: airlineId.toString(), code: 'MS' });
      expect(airlineModel.create).toHaveBeenCalledWith(
        [{ ...dto, logo: null }],
        { session },
      );
      expect(recorder).toHaveBeenCalledTimes(1);
      expect(recorder).toHaveBeenCalledWith(
        {
          actorUserId: admin.id,
          actorRole: 'ADMIN',
          action: 'PROVIDER_CREATED',
          targetType: 'AIRLINE',
          targetId: airlineId,
          metadata: { name: 'EgyptAir', code: 'MS' },
          ip: '10.0.0.1',
        } satisfies AuditRecord,
        session,
      );
      expect(session.commitTransaction).toHaveBeenCalledTimes(1);
    });

    it('records a call without a signed-in user as SYSTEM', async () => {
      service.onAudit(recorder);

      await service.createAirline(dto);

      expect(recorder).toHaveBeenCalledWith(
        expect.objectContaining({
          actorUserId: null,
          actorRole: 'SYSTEM',
          ip: null,
        }),
        session,
      );
    });

    it('rolls the airline back and deletes the stored logo when the entry cannot be written', async () => {
      service.onAudit(recorder);
      recorder.mockRejectedValue(new Error('audit insert failed'));

      await expect(
        service.createAirline(dto, { buffer: PNG }, admin),
      ).rejects.toThrow('audit insert failed');

      expect(session.abortTransaction).toHaveBeenCalledTimes(1);
      expect(session.commitTransaction).not.toHaveBeenCalled();
      expect(storageService.delete).toHaveBeenCalledWith('logo.png');
    });
  });
});
