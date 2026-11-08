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
    updateOne: jest.fn(),
    aggregate: jest.fn(),
    countDocuments: jest.fn(),
    findOne: jest.fn(),
  };
  const referenceDataService = {
    findExistingCountryIds: jest.fn(),
    findCityById: jest.fn(),
  };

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
          dayId: null,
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

  const city = (id: string, countryCode: string) => ({ id, countryCode, timeZone: null });
  const storedDay = (cityId: string, extra: Record<string, unknown> = {}) => ({
    _id: new Types.ObjectId(),
    cityId,
    activities: [],
    budgetEntries: [],
    ...extra,
  });

  describe('addDay (ITN-05)', () => {
    it("returns 404 when the itinerary is unknown or not the caller's", async () => {
      model.findOne.mockReturnValue(queryChain(null));

      await expect(
        service.addDay(OWNER_ID, ITINERARY_ID, { cityId: 'cairo' }),
      ).rejects.toMatchObject({ status: 404 });
      expect(model.findOne).toHaveBeenCalledWith({ _id: ITINERARY_ID, ownerUserId: OWNER_ID });
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('returns 404 for a malformed itinerary id without querying', async () => {
      await expect(service.addDay(OWNER_ID, 'bad', { cityId: 'cairo' })).rejects.toMatchObject({
        status: 404,
      });
      expect(model.findOne).not.toHaveBeenCalled();
    });

    it('rejects an unknown city without writing', async () => {
      model.findOne.mockReturnValue(queryChain(stored({ days: [] })));
      referenceDataService.findCityById.mockResolvedValue(null);

      await expect(
        service.addDay(OWNER_ID, ITINERARY_ID, { cityId: 'atlantis' }),
      ).rejects.toMatchObject({
        status: 400,
        response: { details: { cityId: ['City does not exist'] } },
      });
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it("rejects a city outside the itinerary's countries without writing", async () => {
      model.findOne.mockReturnValue(queryChain(stored({ countryIds: ['EG'], days: [] })));
      referenceDataService.findCityById.mockResolvedValue(city('dubai', 'AE'));

      await expect(
        service.addDay(OWNER_ID, ITINERARY_ID, { cityId: 'dubai' }),
      ).rejects.toMatchObject({
        status: 400,
        response: { details: { cityId: ["The city is not in one of the itinerary's countries"] } },
      });
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('rejects a 61st day without writing', async () => {
      const days = Array.from({ length: 60 }, () => storedDay('cairo'));
      model.findOne.mockReturnValue(queryChain(stored({ days })));
      referenceDataService.findCityById.mockResolvedValue(city('cairo', 'EG'));

      await expect(
        service.addDay(OWNER_ID, ITINERARY_ID, { cityId: 'cairo' }),
      ).rejects.toMatchObject({
        status: 400,
        response: { details: { days: ['An itinerary can have at most 60 days'] } },
      });
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('appends the day under an atomic 60-day cap and returns the numbered detail', async () => {
      const existing = storedDay('cairo');
      model.findOne.mockReturnValue(queryChain(stored({ days: [existing] })));
      referenceDataService.findCityById.mockResolvedValue(city('cairo', 'EG'));
      model.findOneAndUpdate.mockImplementation((_filter, update) =>
        queryChain(
          stored({ days: [existing, update.$push.days], transportCosts: [] }),
        ),
      );

      const detail = await service.addDay(OWNER_ID, ITINERARY_ID, {
        cityId: 'cairo',
        notes: 'Old Cairo',
      });

      const [filter, update, options] = model.findOneAndUpdate.mock.calls[0];
      expect(filter).toEqual({
        _id: ITINERARY_ID,
        ownerUserId: OWNER_ID,
        $expr: { $lt: [{ $size: '$days' }, 60] },
      });
      expect(update.$push.days).toEqual({
        _id: expect.any(Types.ObjectId),
        cityId: 'cairo',
        notes: 'Old Cairo',
        activities: [],
        budgetEntries: [],
      });
      expect(options).toEqual({ returnDocument: 'after', runValidators: true });
      expect(detail.days.map(({ dayNumber, date, notes }) => ({ dayNumber, date, notes }))).toEqual([
        { dayNumber: 1, date: '2026-12-01', notes: null },
        { dayNumber: 2, date: '2026-12-02', notes: 'Old Cairo' },
      ]);
    });

    it('stores blank notes as null', async () => {
      model.findOne.mockReturnValue(queryChain(stored({ days: [] })));
      referenceDataService.findCityById.mockResolvedValue(city('cairo', 'EG'));
      model.findOneAndUpdate.mockReturnValue(queryChain(stored({ days: [] })));

      await service.addDay(OWNER_ID, ITINERARY_ID, { cityId: 'cairo', notes: '' });

      expect(model.findOneAndUpdate.mock.calls[0][1].$push.days.notes).toBeNull();
    });

    it('rejects when a concurrent request filled the last slot', async () => {
      model.findOne.mockReturnValue(queryChain(stored({ days: [] })));
      referenceDataService.findCityById.mockResolvedValue(city('cairo', 'EG'));
      model.findOneAndUpdate.mockReturnValue(queryChain(null));

      await expect(
        service.addDay(OWNER_ID, ITINERARY_ID, { cityId: 'cairo' }),
      ).rejects.toMatchObject({ status: 400, response: { details: { days: expect.any(Array) } } });
    });
  });

  describe('updateDay (ITN-05)', () => {
    const dayId = new Types.ObjectId();

    it('returns 404 for a malformed day id without querying', async () => {
      await expect(
        service.updateDay(OWNER_ID, ITINERARY_ID, 'bad', { notes: 'x' }),
      ).rejects.toMatchObject({ status: 404 });
      expect(model.findOne).not.toHaveBeenCalled();
    });

    it("returns 404 when the itinerary is unknown or not the caller's", async () => {
      model.findOne.mockReturnValue(queryChain(null));

      await expect(
        service.updateDay(OWNER_ID, ITINERARY_ID, dayId.toString(), { notes: 'x' }),
      ).rejects.toMatchObject({ status: 404, response: { message: 'Itinerary not found' } });
    });

    it('returns 404 when the day is not in the itinerary', async () => {
      model.findOne.mockReturnValue(queryChain(stored({ days: [storedDay('cairo')] })));

      await expect(
        service.updateDay(OWNER_ID, ITINERARY_ID, dayId.toString(), { notes: 'x' }),
      ).rejects.toMatchObject({ status: 404, response: { message: 'Day not found' } });
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('sets only the supplied fields on that day', async () => {
      const days = [storedDay('cairo', { _id: dayId })];
      model.findOne.mockReturnValue(queryChain(stored({ days })));
      model.findOneAndUpdate.mockReturnValue(
        queryChain(stored({ days: [{ ...days[0], notes: 'Museum' }] })),
      );

      const detail = await service.updateDay(OWNER_ID, ITINERARY_ID, dayId.toString(), {
        notes: 'Museum',
      });

      expect(model.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: ITINERARY_ID, ownerUserId: OWNER_ID, 'days._id': dayId.toString() },
        { $set: { 'days.$.notes': 'Museum' } },
        { returnDocument: 'after', runValidators: true },
      );
      expect(referenceDataService.findCityById).not.toHaveBeenCalled();
      expect(detail.days[0].notes).toBe('Museum');
    });

    it('clears blank notes to null', async () => {
      model.findOne.mockReturnValue(queryChain(stored({ days: [storedDay('cairo', { _id: dayId })] })));
      model.findOneAndUpdate.mockReturnValue(queryChain(stored({ days: [] })));

      await service.updateDay(OWNER_ID, ITINERARY_ID, dayId.toString(), { notes: '' });

      expect(model.findOneAndUpdate.mock.calls[0][1]).toEqual({ $set: { 'days.$.notes': null } });
    });

    it("validates a new city against the itinerary's countries", async () => {
      model.findOne.mockReturnValue(
        queryChain(stored({ countryIds: ['EG'], days: [storedDay('cairo', { _id: dayId })] })),
      );
      referenceDataService.findCityById.mockResolvedValue(city('dubai', 'AE'));

      await expect(
        service.updateDay(OWNER_ID, ITINERARY_ID, dayId.toString(), { cityId: 'dubai' }),
      ).rejects.toMatchObject({ status: 400 });
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('changes the city when it is allowed', async () => {
      model.findOne.mockReturnValue(
        queryChain(stored({ countryIds: ['EG'], days: [storedDay('cairo', { _id: dayId })] })),
      );
      referenceDataService.findCityById.mockResolvedValue(city('alexandria', 'EG'));
      model.findOneAndUpdate.mockReturnValue(queryChain(stored({ days: [] })));

      await service.updateDay(OWNER_ID, ITINERARY_ID, dayId.toString(), { cityId: 'alexandria' });

      expect(model.findOneAndUpdate.mock.calls[0][1]).toEqual({
        $set: { 'days.$.cityId': 'alexandria' },
      });
    });
  });

  describe('transport costs (ITN-16)', () => {
    const dayId = new Types.ObjectId();
    const costId = new Types.ObjectId();
    const context = () =>
      stored({
        countryIds: ['EG'],
        days: [storedDay('cairo', { _id: dayId }), storedDay('alexandria')],
        transportCosts: [
          { _id: costId, fromCityId: 'cairo', toCityId: 'alexandria', dayId, amountMinor: 500, currency: 'EGP' },
        ],
      });
    const dto = {
      fromCityId: 'cairo',
      toCityId: 'alexandria',
      dayId: dayId.toString(),
      amountMinor: 500,
      currency: 'EGP',
    };

    beforeEach(() => {
      referenceDataService.findCityById.mockImplementation((id: string) =>
        Promise.resolve(city(id, 'EG')),
      );
    });

    it('add: pushes the cost for the owner and returns the itinerary', async () => {
      model.findOne.mockReturnValue(queryChain(context()));
      model.findOneAndUpdate.mockReturnValue(queryChain(context()));

      const result = await service.addTransportCost(OWNER_ID, ITINERARY_ID, dto);

      const [filter, update] = model.findOneAndUpdate.mock.calls[0];
      expect(filter).toEqual({ _id: ITINERARY_ID, ownerUserId: OWNER_ID });
      expect(update.$push.transportCosts).toMatchObject({
        fromCityId: 'cairo',
        toCityId: 'alexandria',
        amountMinor: 500,
        currency: 'EGP',
      });
      expect(result.transportCosts).toHaveLength(1);
    });

    it('add: 404 for a malformed or foreign itinerary', async () => {
      await expect(service.addTransportCost(OWNER_ID, 'nope', dto)).rejects.toMatchObject({ status: 404 });
      model.findOne.mockReturnValue(queryChain(null));
      await expect(service.addTransportCost(OWNER_ID, ITINERARY_ID, dto)).rejects.toMatchObject({ status: 404 });
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it.each([
      ['same city', { toCityId: 'cairo' }, 'toCityId'],
      ['unknown day', { dayId: new Types.ObjectId().toString() }, 'dayId'],
      ['city not in days', { toCityId: 'luxor' }, 'toCityId'],
    ])('add: rejects %s without writing', async (_name, patch, field) => {
      model.findOne.mockReturnValue(queryChain(context()));

      await expect(
        service.addTransportCost(OWNER_ID, ITINERARY_ID, { ...dto, ...patch }),
      ).rejects.toMatchObject({ status: 400, response: { details: { [field]: expect.any(Array) } } });
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('update: sets only the fields sent, filtered by owner', async () => {
      model.findOne.mockReturnValue(queryChain(context()));
      model.findOneAndUpdate.mockReturnValue(queryChain(context()));

      await service.updateTransportCost(OWNER_ID, costId.toString(), { amountMinor: 900, description: '' });

      const [filter, update] = model.findOneAndUpdate.mock.calls[0];
      expect(filter).toEqual({ 'transportCosts._id': costId.toString(), ownerUserId: OWNER_ID });
      expect(update).toEqual({
        $set: { 'transportCosts.$.description': null, 'transportCosts.$.amountMinor': 900 },
      });
    });

    it('update: validates the merged result', async () => {
      model.findOne.mockReturnValue(queryChain(context()));

      await expect(
        service.updateTransportCost(OWNER_ID, costId.toString(), { toCityId: 'cairo' }),
      ).rejects.toMatchObject({ status: 400 });
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('update: 404 for a malformed, unknown or foreign id', async () => {
      await expect(service.updateTransportCost(OWNER_ID, 'nope', { amountMinor: 1 })).rejects.toMatchObject({ status: 404 });
      model.findOne.mockReturnValue(queryChain(null));
      await expect(
        service.updateTransportCost(OWNER_ID, costId.toString(), { amountMinor: 1 }),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('remove: pulls the cost for the owner', async () => {
      model.updateOne.mockReturnValue({ exec: jest.fn().mockResolvedValue({ matchedCount: 1 }) });

      await service.removeTransportCost(OWNER_ID, costId.toString());

      const [filter, update] = model.updateOne.mock.calls[0];
      expect(filter).toEqual({ 'transportCosts._id': costId.toString(), ownerUserId: OWNER_ID });
      expect(update).toEqual({ $pull: { transportCosts: { _id: costId } } });
    });

    it('remove: 404 when nothing matched or the id is malformed', async () => {
      model.updateOne.mockReturnValue({ exec: jest.fn().mockResolvedValue({ matchedCount: 0 }) });
      await expect(service.removeTransportCost(OWNER_ID, costId.toString())).rejects.toMatchObject({ status: 404 });
      await expect(service.removeTransportCost(OWNER_ID, 'nope')).rejects.toMatchObject({ status: 404 });
    });
  });
});
