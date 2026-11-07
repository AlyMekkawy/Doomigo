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
    aggregate: jest.fn(),
    countDocuments: jest.fn(),
    findOne: jest.fn(),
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

  describe('listMine (ITN-03)', () => {
    it("pages through the caller's itineraries, most recently updated first", async () => {
      const row = {
        _id: new Types.ObjectId(ITINERARY_ID),
        title: 'Cairo trip',
        countryIds: ['EG'],
        startDate: '2026-12-01',
        dayCount: 3,
        visibility: Visibility.PRIVATE,
        updatedAt: new Date('2026-11-02T00:00:00.000Z'),
      };
      model.aggregate.mockReturnValue({ exec: jest.fn().mockResolvedValue([row]) });
      model.countDocuments.mockReturnValue({ exec: jest.fn().mockResolvedValue(21) });

      const result = await service.listMine(OWNER_ID, { page: 3, limit: 10 });

      const [pipeline] = model.aggregate.mock.calls[0];
      expect(pipeline[0]).toEqual({ $match: { ownerUserId: new Types.ObjectId(OWNER_ID) } });
      expect(pipeline[1]).toEqual({ $sort: { updatedAt: -1, _id: -1 } });
      expect(pipeline[2]).toEqual({ $skip: 20 });
      expect(pipeline[3]).toEqual({ $limit: 10 });
      expect(pipeline[4].$project.dayCount).toEqual({ $size: '$days' });
      expect(model.countDocuments).toHaveBeenCalledWith({ ownerUserId: OWNER_ID });
      expect(result).toEqual({
        items: [
          {
            id: ITINERARY_ID,
            title: 'Cairo trip',
            countryIds: ['EG'],
            startDate: '2026-12-01',
            dayCount: 3,
            visibility: Visibility.PRIVATE,
            updatedAt: new Date('2026-11-02T00:00:00.000Z'),
          },
        ],
        page: 3,
        limit: 10,
        total: 21,
      });
    });
  });

  describe('getById (ITN-03)', () => {
    const findOneReturns = (doc: unknown) =>
      model.findOne.mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(doc),
      });

    const day = (cityId: string, extra: Record<string, unknown> = {}) => ({
      _id: new Types.ObjectId(),
      cityId,
      activities: [],
      budgetEntries: [],
      ...extra,
    });

    it('returns 404 for a malformed id without querying', async () => {
      await expect(service.getById(OWNER_ID, 'bad')).rejects.toMatchObject({ status: 404 });
      expect(model.findOne).not.toHaveBeenCalled();
    });

    it("returns 404 when the itinerary is unknown or not the caller's", async () => {
      findOneReturns(null);

      await expect(service.getById(OWNER_ID, ITINERARY_ID)).rejects.toMatchObject({
        status: 404,
        response: { code: 'NOT_FOUND' },
      });
      expect(model.findOne).toHaveBeenCalledWith({ _id: ITINERARY_ID, ownerUserId: OWNER_ID });
    });

    it('derives day numbers and dates from array order, across a year boundary', async () => {
      const days = [day('cairo'), day('cairo'), day('dubai'), day('cairo')];
      findOneReturns(stored({ startDate: '2026-12-30', days, transportCosts: [] }));

      const detail = await service.getById(OWNER_ID, ITINERARY_ID);

      expect(detail.days.map(({ dayNumber, date }) => ({ dayNumber, date }))).toEqual([
        { dayNumber: 1, date: '2026-12-30' },
        { dayNumber: 2, date: '2026-12-31' },
        { dayNumber: 3, date: '2027-01-01' },
        { dayNumber: 4, date: '2027-01-02' },
      ]);
      expect(detail.days[0].id).toBe(days[0]._id.toString());
      expect(detail.cityGroups).toEqual([
        { cityId: 'cairo', fromDay: 1, toDay: 2 },
        { cityId: 'dubai', fromDay: 3, toDay: 3 },
        { cityId: 'cairo', fromDay: 4, toDay: 4 },
      ]);
    });

    it('maps nested ids and never exposes image storage keys', async () => {
      const imageId = new Types.ObjectId();
      const activityId = new Types.ObjectId();
      const budgetId = new Types.ObjectId();
      const costId = new Types.ObjectId();
      const uploadedAt = new Date('2026-11-03T00:00:00.000Z');
      findOneReturns(
        stored({
          days: [
            day('cairo', {
              notes: 'Pyramids',
              activities: [
                {
                  _id: activityId,
                  title: 'Giza',
                  attractionId: 'att-1',
                  startTime: '09:00',
                  images: [
                    {
                      _id: imageId,
                      url: '/uploads/a.png',
                      storageKey: 'a.png',
                      mimeType: 'image/png',
                      sizeBytes: 10,
                      uploadedAt,
                    },
                  ],
                },
              ],
              budgetEntries: [
                { _id: budgetId, category: 'FOOD', amountMinor: 500, currency: 'EGP' },
              ],
            }),
          ],
          transportCosts: [
            {
              _id: costId,
              fromCityId: 'cairo',
              toCityId: 'dubai',
              mode: 'FLIGHT',
              amountMinor: 18000,
              currency: 'USD',
            },
          ],
          displayCurrency: 'USD',
        }),
      );

      const detail = await service.getById(OWNER_ID, ITINERARY_ID);

      expect(detail.days[0].notes).toBe('Pyramids');
      expect(detail.days[0].activities).toEqual([
        {
          id: activityId.toString(),
          title: 'Giza',
          description: null,
          attractionId: 'att-1',
          startTime: '09:00',
          images: [
            {
              id: imageId.toString(),
              url: '/uploads/a.png',
              mimeType: 'image/png',
              sizeBytes: 10,
              uploadedAt,
            },
          ],
        },
      ]);
      expect(detail.days[0].budgetEntries).toEqual([
        {
          id: budgetId.toString(),
          category: 'FOOD',
          description: null,
          amountMinor: 500,
          currency: 'EGP',
        },
      ]);
      expect(detail.transportCosts).toEqual([
        {
          id: costId.toString(),
          fromCityId: 'cairo',
          toCityId: 'dubai',
          mode: 'FLIGHT',
          description: null,
          amountMinor: 18000,
          currency: 'USD',
        },
      ]);
      expect(JSON.stringify(detail)).not.toContain('storageKey');
      expect(detail).toMatchObject({
        description: null,
        publishedAt: null,
        clonedFrom: null,
        displayCurrency: 'USD',
      });
    });
  });
});
