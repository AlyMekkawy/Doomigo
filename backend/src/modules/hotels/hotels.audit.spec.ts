import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import type { AuditRecord } from '../../common/audit/audit-recorder';
import { StorageService } from '../../common/media/storage.service';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { UsersService } from '../users/users.service';
import { CreateHotelDto } from './dto/create-hotel.dto';
import { HotelsService } from './hotels.service';
import { Hotel } from './schemas/hotel.schema';
import { RoomAvailability } from './schemas/room-availability.schema';
import { Room } from './schemas/room.schema';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

// GEN-07: hotel creation writes PROVIDER_CREATED through the registered recorder, in the
// same transaction as the insert. Without a recorder nothing changes.
describe('HotelsService audit entries (GEN-07)', () => {
  let service: HotelsService;

  const session = {
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    abortTransaction: jest.fn(),
    inTransaction: jest.fn(),
    endSession: jest.fn(),
  };
  const connection = { startSession: jest.fn() };
  const model = { create: jest.fn() };
  const referenceDataService = { findCityById: jest.fn() };
  const storageService = { save: jest.fn(), delete: jest.fn() };
  const recorder = jest.fn();

  const hotelId = new Types.ObjectId();
  const admin = { id: new Types.ObjectId().toString(), ip: '10.0.0.1' };
  const dto: CreateHotelDto = {
    name: 'Nile Palace',
    address: '1 Corniche El Nil',
    cityId: 'cairo',
    checkInTime: '14:00',
    checkOutTime: '12:00',
  };
  const persisted = (fields: Record<string, unknown>) => ({
    _id: hotelId,
    ...fields,
    images: [],
  });

  beforeEach(async () => {
    jest.resetAllMocks();
    connection.startSession.mockResolvedValue(session);
    session.inTransaction.mockReturnValue(true);
    recorder.mockResolvedValue(undefined);
    referenceDataService.findCityById.mockResolvedValue({
      id: 'cairo',
      countryCode: 'EG',
      timeZone: 'Africa/Cairo',
    });
    model.create.mockImplementation(
      (docs: Record<string, unknown> | Record<string, unknown>[]) =>
        Promise.resolve(
          Array.isArray(docs) ? docs.map(persisted) : persisted(docs),
        ),
    );
    storageService.save.mockResolvedValue({
      url: '/api/uploads/k.png',
      storageKey: 'k.png',
    });
    storageService.delete.mockResolvedValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HotelsService,
        { provide: getModelToken(Hotel.name), useValue: model },
        { provide: getModelToken(Room.name), useValue: {} },
        { provide: getModelToken(RoomAvailability.name), useValue: {} },
        { provide: ReferenceDataService, useValue: referenceDataService },
        { provide: StorageService, useValue: storageService },
        { provide: UsersService, useValue: {} },
        { provide: getConnectionToken(), useValue: connection },
      ],
    }).compile();
    service = module.get(HotelsService);
  });

  it('without a recorder, inserts exactly as before: one document, no transaction', async () => {
    await service.create(dto, [], admin);

    expect(model.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Nile Palace', cityId: 'cairo' }),
    );
    expect(connection.startSession).not.toHaveBeenCalled();
  });

  it('inserts the hotel and writes PROVIDER_CREATED in the same transaction', async () => {
    service.onAudit(recorder);

    const hotel = await service.create(dto, [], admin);

    expect(hotel).toMatchObject({
      id: hotelId.toString(),
      name: 'Nile Palace',
    });
    expect(model.create).toHaveBeenCalledWith(
      [expect.objectContaining({ name: 'Nile Palace', cityId: 'cairo' })],
      { session },
    );
    expect(recorder).toHaveBeenCalledTimes(1);
    expect(recorder).toHaveBeenCalledWith(
      {
        actorUserId: admin.id,
        actorRole: 'ADMIN',
        action: 'PROVIDER_CREATED',
        targetType: 'HOTEL',
        targetId: hotelId,
        metadata: { name: 'Nile Palace', cityId: 'cairo' },
        ip: '10.0.0.1',
      } satisfies AuditRecord,
      session,
    );
    expect(session.commitTransaction).toHaveBeenCalledTimes(1);
  });

  it('records a call without a signed-in user as SYSTEM', async () => {
    service.onAudit(recorder);

    await service.create(dto, []);

    expect(recorder).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: null,
        actorRole: 'SYSTEM',
        ip: null,
      }),
      session,
    );
  });

  it('rolls the hotel back and deletes the stored photos when the entry cannot be written', async () => {
    service.onAudit(recorder);
    recorder.mockRejectedValue(new Error('audit insert failed'));

    await expect(service.create(dto, [{ buffer: PNG }], admin)).rejects.toThrow(
      'audit insert failed',
    );

    expect(session.abortTransaction).toHaveBeenCalledTimes(1);
    expect(session.commitTransaction).not.toHaveBeenCalled();
    expect(storageService.delete).toHaveBeenCalledWith('k.png');
  });
});
