import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { StorageService } from '../../common/media/storage.service';
import { MAX_IMAGE_BYTES } from '../../config/business.constants';
import { ProviderType } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { FlightsService } from './flights.service';
import { Airline } from './schemas/airline.schema';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32, 1),
]);
const at = new Date('2026-11-01T00:00:00.000Z');

// A query whose terminal call is exec(); select() chains.
type Query = { select: jest.Mock; exec: jest.Mock };
const query = (result: unknown): Query => {
  const chain: Query = { select: jest.fn(), exec: jest.fn() };
  chain.select.mockReturnValue(chain);
  chain.exec.mockResolvedValue(result);
  return chain;
};
const rejectingQuery = (error: unknown) => ({
  select: jest.fn(),
  exec: jest.fn().mockRejectedValue(error),
});
const duplicateKey = () =>
  Object.assign(new Error('E11000 duplicate key'), { code: 11000 });

const responseOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return (error as BadRequestException).getResponse() as Record<
      string,
      unknown
    >;
  }
  throw new Error('expected the call to fail');
};

describe('FlightsService (FLT-01)', () => {
  let service: FlightsService;

  const airlineId = new Types.ObjectId();
  const moderatorId = new Types.ObjectId().toString();
  const oldLogo = {
    _id: new Types.ObjectId(),
    url: '/uploads/old-logo.png',
    storageKey: 'old-logo.png',
    mimeType: 'image/png',
    sizeBytes: 1000,
    uploadedAt: at,
  };
  const stored = (fields: Record<string, unknown> = {}) => ({
    _id: airlineId,
    name: 'EgyptAir',
    code: 'MS',
    description: 'National carrier',
    logo: null,
    isActive: true,
    baggagePolicy: null,
    cancellationPolicy: null,
    createdAt: at,
    updatedAt: at,
    ...fields,
  });

  const airlineModel = {
    create: jest.fn(),
    exists: jest.fn(),
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
  };
  const usersService = { findAssignedProviderId: jest.fn() };
  const storageService = { save: jest.fn(), delete: jest.fn() };

  // The assigned moderator edits an existing airline whose code check passes.
  const arrangeUpdate = (current = stored()) => {
    usersService.findAssignedProviderId.mockResolvedValue(airlineId.toString());
    airlineModel.findOne.mockReturnValue(query(current));
    airlineModel.exists.mockReturnValue(query(null));
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    storageService.save.mockResolvedValue({
      url: '/uploads/new-logo.png',
      storageKey: 'new-logo.png',
    });
    storageService.delete.mockResolvedValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightsService,
        { provide: getModelToken(Airline.name), useValue: airlineModel },
        { provide: UsersService, useValue: usersService },
        { provide: StorageService, useValue: storageService },
      ],
    }).compile();

    service = module.get<FlightsService>(FlightsService);
  });

  describe('createAirline', () => {
    const dto = { name: 'EgyptAir', code: 'MS', description: 'Flag carrier' };

    beforeEach(() => {
      airlineModel.exists.mockReturnValue(query(null));
      airlineModel.create.mockImplementation(
        (fields: Record<string, unknown>) => Promise.resolve(stored(fields)),
      );
    });

    it('creates the airline and returns the public profile only', async () => {
      const result = await service.createAirline(dto);

      expect(airlineModel.exists).toHaveBeenCalledWith({ code: 'MS' });
      expect(airlineModel.create).toHaveBeenCalledWith({
        ...dto,
        logo: null,
      });
      expect(result).toEqual({
        id: airlineId.toString(),
        name: 'EgyptAir',
        code: 'MS',
        description: 'Flag carrier',
        logo: null,
        createdAt: at,
        updatedAt: at,
      });
    });

    it('stores a PNG logo and returns it without its storage key', async () => {
      const result = await service.createAirline(dto, { buffer: PNG });

      expect(storageService.save).toHaveBeenCalledWith(PNG, 'image/png');
      expect(result.logo).toEqual({
        id: expect.any(String),
        url: '/uploads/new-logo.png',
        mimeType: 'image/png',
        sizeBytes: PNG.length,
        uploadedAt: expect.any(Date),
      });
    });

    it('rejects a logo that is not a JPG or PNG on the logo field, storing nothing', async () => {
      const response = await responseOf(
        service.createAirline(dto, { buffer: Buffer.from('GIF89a....') }),
      );

      expect(response).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { logo: [expect.any(String)] },
      });
      expect(storageService.save).not.toHaveBeenCalled();
    });

    it('rejects a logo over the size limit with 413', async () => {
      const big = Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES)]);

      await expect(service.createAirline(dto, { buffer: big })).rejects.toThrow(
        PayloadTooLargeException,
      );
    });

    it('rejects a code already in use with 409 AIRLINE_CODE_TAKEN', async () => {
      airlineModel.exists.mockReturnValue(query({ _id: new Types.ObjectId() }));

      const response = await responseOf(service.createAirline(dto));

      expect(response).toMatchObject({
        statusCode: 409,
        code: 'AIRLINE_CODE_TAKEN',
        details: { code: [expect.any(String)] },
      });
      expect(airlineModel.create).not.toHaveBeenCalled();
    });

    it('turns a duplicate-key race into 409 and deletes the stored logo', async () => {
      airlineModel.create.mockRejectedValue(duplicateKey());

      await expect(service.createAirline(dto, { buffer: PNG })).rejects.toThrow(
        ConflictException,
      );
      expect(storageService.delete).toHaveBeenCalledWith('new-logo.png');
    });

    it('deletes the stored logo when the insert fails for another reason', async () => {
      airlineModel.create.mockRejectedValue(new Error('db down'));

      await expect(service.createAirline(dto, { buffer: PNG })).rejects.toThrow(
        'db down',
      );
      expect(storageService.delete).toHaveBeenCalledWith('new-logo.png');
    });
  });

  describe('findAirlineById', () => {
    it('returns the public profile of an active airline', async () => {
      airlineModel.findOne.mockReturnValue(query(stored({ logo: oldLogo })));

      const result = await service.findAirlineById(airlineId.toString());

      expect(airlineModel.findOne).toHaveBeenCalledWith({
        _id: airlineId.toString(),
        isActive: true,
      });
      expect(result.logo).toEqual({
        id: oldLogo._id.toString(),
        url: oldLogo.url,
        mimeType: 'image/png',
        sizeBytes: 1000,
        uploadedAt: at,
      });
      expect(Object.keys(result).sort()).toEqual(
        [
          'code',
          'createdAt',
          'description',
          'id',
          'logo',
          'name',
          'updatedAt',
        ].sort(),
      );
    });

    it('reports a missing description as null', async () => {
      airlineModel.findOne.mockReturnValue(
        query(stored({ description: undefined })),
      );

      const result = await service.findAirlineById(airlineId.toString());

      expect(result.description).toBeNull();
    });

    it('returns 404 for a malformed id without querying', async () => {
      await expect(service.findAirlineById('invalid-id')).rejects.toThrow(
        NotFoundException,
      );
      expect(airlineModel.findOne).not.toHaveBeenCalled();
    });

    it('returns 404 for an unknown or inactive airline', async () => {
      airlineModel.findOne.mockReturnValue(query(null));

      await expect(
        service.findAirlineById(airlineId.toString()),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('updateAirline', () => {
    const id = airlineId.toString();

    it('updates the sent fields for the assigned moderator', async () => {
      arrangeUpdate();
      airlineModel.findOneAndUpdate.mockReturnValue(
        query(stored({ name: 'EgyptAir Express', code: 'MX' })),
      );

      const result = await service.updateAirline(id, moderatorId, {
        name: 'EgyptAir Express',
        code: 'MX',
      });

      expect(usersService.findAssignedProviderId).toHaveBeenCalledWith(
        moderatorId,
        ProviderType.AIRLINE,
      );
      expect(airlineModel.exists).toHaveBeenCalledWith({
        code: 'MX',
        _id: { $ne: airlineId },
      });
      expect(airlineModel.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: id, isActive: true },
        { $set: { name: 'EgyptAir Express', code: 'MX' } },
        { returnDocument: 'after', runValidators: true },
      );
      expect(result).toMatchObject({ name: 'EgyptAir Express', code: 'MX' });
    });

    it('rejects an empty change with 400 before any lookup', async () => {
      const response = await responseOf(
        service.updateAirline(id, moderatorId, {}),
      );

      expect(response).toMatchObject({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
      });
      expect(usersService.findAssignedProviderId).not.toHaveBeenCalled();
    });

    it('rejects a moderator of another airline with 403', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(
        new Types.ObjectId().toString(),
      );

      await expect(
        service.updateAirline(id, moderatorId, { name: 'X' }),
      ).rejects.toThrow(ForbiddenException);
      expect(airlineModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('rejects a moderator with no assignment with 403', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(null);

      await expect(
        service.updateAirline(id, moderatorId, { name: 'X' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('returns 404 for an inactive airline', async () => {
      arrangeUpdate();
      airlineModel.findOne.mockReturnValue(query(null));

      await expect(
        service.updateAirline(id, moderatorId, { name: 'X' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('rejects a code used by another airline with 409', async () => {
      arrangeUpdate();
      airlineModel.exists.mockReturnValue(query({ _id: new Types.ObjectId() }));

      await expect(
        service.updateAirline(id, moderatorId, { code: 'EK' }),
      ).rejects.toThrow(ConflictException);
      expect(airlineModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('replaces the logo and deletes the old file only after the update', async () => {
      arrangeUpdate(stored({ logo: oldLogo }));
      const order: string[] = [];
      airlineModel.findOneAndUpdate.mockImplementation(() => {
        order.push('update');
        return query(stored());
      });
      storageService.delete.mockImplementation(() => {
        order.push('delete old');
        return Promise.resolve();
      });

      await service.updateAirline(id, moderatorId, {}, { buffer: PNG });

      const [, set] = airlineModel.findOneAndUpdate.mock.calls[0] as [
        unknown,
        { $set: { logo: { storageKey: string } } },
      ];
      expect(set.$set.logo.storageKey).toBe('new-logo.png');
      expect(storageService.delete).toHaveBeenCalledWith('old-logo.png');
      expect(order).toEqual(['update', 'delete old']);
    });

    it('keeps the old logo and deletes the new file when the update fails', async () => {
      arrangeUpdate(stored({ logo: oldLogo }));
      airlineModel.findOneAndUpdate.mockReturnValue(
        rejectingQuery(new Error('db down')),
      );

      await expect(
        service.updateAirline(id, moderatorId, {}, { buffer: PNG }),
      ).rejects.toThrow('db down');
      expect(storageService.delete).toHaveBeenCalledTimes(1);
      expect(storageService.delete).toHaveBeenCalledWith('new-logo.png');
    });

    it('deletes the new file when the airline disappeared meanwhile', async () => {
      arrangeUpdate(stored({ logo: oldLogo }));
      airlineModel.findOneAndUpdate.mockReturnValue(query(null));

      await expect(
        service.updateAirline(id, moderatorId, {}, { buffer: PNG }),
      ).rejects.toThrow(NotFoundException);
      expect(storageService.delete).toHaveBeenCalledWith('new-logo.png');
      expect(storageService.delete).not.toHaveBeenCalledWith('old-logo.png');
    });

    it('replaces the logo only if it is still the one read before', async () => {
      arrangeUpdate(stored({ logo: oldLogo }));
      airlineModel.findOneAndUpdate.mockReturnValue(query(stored()));

      await service.updateAirline(id, moderatorId, {}, { buffer: PNG });

      expect(airlineModel.findOneAndUpdate.mock.calls[0][0]).toEqual({
        _id: id,
        isActive: true,
        'logo._id': oldLogo._id,
      });
    });

    it('returns 409 AIRLINE_LOGO_CHANGED when a parallel request replaced the logo first', async () => {
      arrangeUpdate(stored({ logo: oldLogo }));
      airlineModel.findOneAndUpdate.mockReturnValue(query(null));
      // No code change, so the only lookup is "is the airline still active?".
      airlineModel.exists.mockReturnValue(query({ _id: airlineId }));

      const response = await responseOf(
        service.updateAirline(id, moderatorId, {}, { buffer: PNG }),
      );

      expect(response).toMatchObject({ statusCode: 409, code: 'AIRLINE_LOGO_CHANGED' });
      // Neither the winner's logo nor the old one is touched; only this request's file goes.
      expect(storageService.delete).toHaveBeenCalledTimes(1);
      expect(storageService.delete).toHaveBeenCalledWith('new-logo.png');
    });

    it('turns a duplicate-key race on the code into 409', async () => {
      arrangeUpdate();
      airlineModel.findOneAndUpdate.mockReturnValue(
        rejectingQuery(duplicateKey()),
      );

      const response = await responseOf(
        service.updateAirline(id, moderatorId, { code: 'EK' }),
      );

      expect(response).toMatchObject({ code: 'AIRLINE_CODE_TAKEN' });
    });
  });
});
