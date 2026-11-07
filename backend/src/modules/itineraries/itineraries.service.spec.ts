import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { ReferenceDataService } from '../reference-data/reference-data.service';
import { Visibility } from './itineraries.enums';
import { ItinerariesService } from './itineraries.service';
import { Itinerary } from './schemas/itinerary.schema';

const OWNER_ID = new Types.ObjectId().toString();
const ITINERARY_ID = new Types.ObjectId().toString();

const stored = (overrides: Record<string, unknown> = {}) => ({
  _id: new Types.ObjectId(ITINERARY_ID),
  title: 'Cairo trip',
  countryIds: ['EG'],
  startDate: '2026-12-01',
  visibility: Visibility.PRIVATE,
  createdAt: new Date('2026-11-01T00:00:00.000Z'),
  updatedAt: new Date('2026-11-01T00:00:00.000Z'),
  ...overrides,
});

const queryChain = (result: unknown) => ({
  select: jest.fn().mockReturnThis(),
  lean: jest.fn().mockReturnThis(),
  exec: jest.fn().mockResolvedValue(result),
});

describe('ItinerariesService', () => {
  let service: ItinerariesService;
  const model = {
    create: jest.fn(),
    findOneAndUpdate: jest.fn(),
    deleteOne: jest.fn(),
  };
  const referenceDataService = { findExistingCountryIds: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ItinerariesService,
        { provide: getModelToken(Itinerary.name), useValue: model },
        { provide: ReferenceDataService, useValue: referenceDataService },
      ],
    }).compile();

    service = module.get(ItinerariesService);
  });

  describe('create (ITN-01)', () => {
    const dto = { title: 'Cairo trip', countryIds: ['EG', 'ZZ'], startDate: '2026-12-01' };

    it('rejects unknown country codes without writing', async () => {
      referenceDataService.findExistingCountryIds.mockResolvedValue(new Set(['EG']));

      await expect(service.create(OWNER_ID, dto)).rejects.toMatchObject({
        status: 400,
        response: { code: 'VALIDATION_FAILED', details: { countryIds: ['Unknown country code(s): ZZ'] } },
      });
      expect(model.create).not.toHaveBeenCalled();
    });

    it('stores the itinerary for the caller and returns it', async () => {
      referenceDataService.findExistingCountryIds.mockResolvedValue(new Set(['EG', 'ZZ']));
      model.create.mockResolvedValue(stored({ countryIds: ['EG', 'ZZ'] }));

      const result = await service.create(OWNER_ID, dto);

      expect(model.create).toHaveBeenCalledWith({
        ownerUserId: OWNER_ID,
        title: 'Cairo trip',
        countryIds: ['EG', 'ZZ'],
        startDate: '2026-12-01',
      });
      expect(result).toEqual({
        id: ITINERARY_ID,
        title: 'Cairo trip',
        countryIds: ['EG', 'ZZ'],
        startDate: '2026-12-01',
        visibility: Visibility.PRIVATE,
        createdAt: new Date('2026-11-01T00:00:00.000Z'),
        updatedAt: new Date('2026-11-01T00:00:00.000Z'),
      });
    });
  });

  describe('update (ITN-01)', () => {
    it('sets only the supplied fields on the caller\'s itinerary', async () => {
      model.findOneAndUpdate.mockReturnValue(queryChain(stored({ title: 'Renamed' })));

      const result = await service.update(OWNER_ID, ITINERARY_ID, { title: 'Renamed' });

      expect(model.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: ITINERARY_ID, ownerUserId: OWNER_ID },
        { $set: { title: 'Renamed' } },
        { returnDocument: 'after', runValidators: true },
      );
      expect(referenceDataService.findExistingCountryIds).not.toHaveBeenCalled();
      expect(result.title).toBe('Renamed');
    });

    it('checks edited countries before writing', async () => {
      referenceDataService.findExistingCountryIds.mockResolvedValue(new Set());

      await expect(
        service.update(OWNER_ID, ITINERARY_ID, { countryIds: ['ZZ'] }),
      ).rejects.toMatchObject({ status: 400 });
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('returns 404 when the itinerary is unknown or not the caller\'s', async () => {
      model.findOneAndUpdate.mockReturnValue(queryChain(null));

      await expect(
        service.update(OWNER_ID, ITINERARY_ID, { title: 'x' }),
      ).rejects.toMatchObject({ status: 404, response: { code: 'NOT_FOUND' } });
    });

    it('returns 404 for a malformed id without querying', async () => {
      await expect(service.update(OWNER_ID, 'bad', { title: 'x' })).rejects.toMatchObject({
        status: 404,
      });
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });
  });

  describe('remove (ITN-01)', () => {
    const deleted = (deletedCount: number) => ({
      exec: jest.fn().mockResolvedValue({ deletedCount }),
    });

    it('deletes only the caller\'s itinerary', async () => {
      model.deleteOne.mockReturnValue(deleted(1));

      await expect(service.remove(OWNER_ID, ITINERARY_ID)).resolves.toBeUndefined();
      expect(model.deleteOne).toHaveBeenCalledWith({ _id: ITINERARY_ID, ownerUserId: OWNER_ID });
    });

    it('returns 404 when nothing was deleted', async () => {
      model.deleteOne.mockReturnValue(deleted(0));

      await expect(service.remove(OWNER_ID, ITINERARY_ID)).rejects.toMatchObject({ status: 404 });
    });

    it('returns 404 for a malformed id without querying', async () => {
      await expect(service.remove(OWNER_ID, 'bad')).rejects.toMatchObject({ status: 404 });
      expect(model.deleteOne).not.toHaveBeenCalled();
    });
  });
});
