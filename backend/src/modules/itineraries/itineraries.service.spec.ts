import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { ImageUploadService } from '../../common/media/image-upload.service';
import { StorageService } from '../../common/media/storage.service';
import { FlightBookingsService } from '../flight-bookings/flight-bookings.service';
import { FlightSearchSortBy, SortOrder } from '../flights/flights.enums';
import { FlightsService } from '../flights/flights.service';
import { HotelBookingsService } from '../hotel-bookings/hotel-bookings.service';
import { HotelsService } from '../hotels/hotels.service';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { CabinClass } from '../../common/enums/shared.enums';
import { ItineraryFlightTripType, LinkedBookingType, Visibility } from './itineraries.enums';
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
    findOneAndDelete: jest.fn(),
    updateOne: jest.fn(),
    aggregate: jest.fn(),
    countDocuments: jest.fn(),
    findOne: jest.fn(),
    findById: jest.fn(),
    exists: jest.fn(),
  };
  const referenceDataService = {
    findExistingCountryIds: jest.fn(),
    findCityById: jest.fn(),
    isSupportedCurrency: jest.fn(),
    findCitiesByIds: jest.fn(),
    findCityNamesByIds: jest.fn(),
    findCountryNamesByIds: jest.fn(),
    findAllAirports: jest.fn(),
  };
  const flightsService = { searchFlights: jest.fn() };
  const imageUploadService = { processUpload: jest.fn() };
  const storageService = { delete: jest.fn() };
  const hotelsService = { searchHotels: jest.fn() };
  const flightBookingsService = { findForItinerary: jest.fn() };
  const hotelBookingsService = { findForItinerary: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    storageService.delete.mockResolvedValue(undefined);
    referenceDataService.isSupportedCurrency.mockResolvedValue(true);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ItinerariesService,
        { provide: getModelToken(Itinerary.name), useValue: model },
        { provide: ReferenceDataService, useValue: referenceDataService },
        { provide: ImageUploadService, useValue: imageUploadService },
        { provide: StorageService, useValue: storageService },
        { provide: HotelsService, useValue: hotelsService },
        { provide: FlightBookingsService, useValue: flightBookingsService },
        { provide: HotelBookingsService, useValue: hotelBookingsService },
        { provide: FlightsService, useValue: flightsService },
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

    describe('changing countries with existing days', () => {
      const cityRef = (id: string, countryCode: string) => ({
        id,
        countryCode,
        timeZone: null,
      });

      beforeEach(() => {
        referenceDataService.findExistingCountryIds.mockResolvedValue(
          new Set(['EG', 'AE']),
        );
        model.findOne.mockReturnValue(
          queryChain({
            days: [{ cityId: 'cairo' }, { cityId: 'dubai' }, { cityId: 'dubai' }],
          }),
        );
        referenceDataService.findCitiesByIds.mockResolvedValue(
          new Map([
            ['cairo', cityRef('cairo', 'EG')],
            ['dubai', cityRef('dubai', 'AE')],
          ]),
        );
      });

      it("rejects removing a country that days' cities are in, naming the days", async () => {
        await expect(
          service.update(OWNER_ID, ITINERARY_ID, { countryIds: ['EG'] }),
        ).rejects.toMatchObject({
          status: 400,
          response: {
            code: 'VALIDATION_FAILED',
            details: { countryIds: [expect.stringMatching(/^Day 2, 3 are in AE;/)] },
          },
        });
        expect(referenceDataService.findCitiesByIds).toHaveBeenCalledWith([
          'cairo',
          'dubai',
          'dubai',
        ]);
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
      });

      it('allows a change that still covers every day', async () => {
        model.findOneAndUpdate.mockReturnValue(
          queryChain(stored({ countryIds: ['AE', 'EG'] })),
        );

        await service.update(OWNER_ID, ITINERARY_ID, { countryIds: ['AE', 'EG'] });

        expect(model.findOneAndUpdate).toHaveBeenCalled();
      });

      it('skips the city lookup for an itinerary without days', async () => {
        model.findOne.mockReturnValue(queryChain({ days: [] }));
        model.findOneAndUpdate.mockReturnValue(queryChain(stored()));

        await service.update(OWNER_ID, ITINERARY_ID, { countryIds: ['EG'] });

        expect(referenceDataService.findCitiesByIds).not.toHaveBeenCalled();
      });

      it("returns 404 when the itinerary is unknown or not the caller's", async () => {
        model.findOne.mockReturnValue(queryChain(null));

        await expect(
          service.update(OWNER_ID, ITINERARY_ID, { countryIds: ['EG'] }),
        ).rejects.toMatchObject({ status: 404 });
      });
    });
  });

  describe('update visibility (ITN-20)', () => {
    const exec = jest.fn();

    beforeEach(() => {
      model.updateOne.mockReturnValue({ exec });
    });

    it('sets publishedAt once, filtered on publishedAt: null, on the first publish', async () => {
      model.findOneAndUpdate.mockReturnValue(
        queryChain(
          stored({ visibility: Visibility.PUBLIC, publishedAt: null }),
        ),
      );

      const result = await service.update(OWNER_ID, ITINERARY_ID, {
        visibility: Visibility.PUBLIC,
      });

      expect(model.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: ITINERARY_ID, ownerUserId: OWNER_ID },
        { $set: { visibility: Visibility.PUBLIC } },
        { returnDocument: 'after', runValidators: true },
      );
      expect(model.updateOne).toHaveBeenCalledWith(
        { _id: ITINERARY_ID, ownerUserId: OWNER_ID, publishedAt: null },
        { $set: { publishedAt: expect.any(Date) } },
        { timestamps: false },
      );
      expect(result.visibility).toBe(Visibility.PUBLIC);
      expect(result).not.toHaveProperty('publishedAt');
    });

    it('keeps an existing publishedAt when published again', async () => {
      model.findOneAndUpdate.mockReturnValue(
        queryChain(
          stored({
            visibility: Visibility.PUBLIC,
            publishedAt: new Date('2026-10-01'),
          }),
        ),
      );

      await service.update(OWNER_ID, ITINERARY_ID, {
        visibility: Visibility.PUBLIC,
      });

      expect(model.updateOne).not.toHaveBeenCalled();
    });

    it('does not touch publishedAt when set to PRIVATE', async () => {
      model.findOneAndUpdate.mockReturnValue(
        queryChain(
          stored({
            visibility: Visibility.PRIVATE,
            publishedAt: new Date('2026-10-01'),
          }),
        ),
      );

      await service.update(OWNER_ID, ITINERARY_ID, {
        visibility: Visibility.PRIVATE,
      });

      expect(model.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: ITINERARY_ID, ownerUserId: OWNER_ID },
        { $set: { visibility: Visibility.PRIVATE } },
        { returnDocument: 'after', runValidators: true },
      );
      expect(model.updateOne).not.toHaveBeenCalled();
    });

    it("returns 404 for someone else's itinerary and writes nothing more", async () => {
      model.findOneAndUpdate.mockReturnValue(queryChain(null));

      await expect(
        service.update(OWNER_ID, ITINERARY_ID, {
          visibility: Visibility.PUBLIC,
        }),
      ).rejects.toMatchObject({ status: 404, response: { code: 'NOT_FOUND' } });
      expect(model.updateOne).not.toHaveBeenCalled();
    });
  });

  describe('remove (ITN-01)', () => {
    it('deletes only the caller\'s itinerary', async () => {
      model.findOneAndDelete.mockReturnValue(queryChain({ _id: ITINERARY_ID, days: [] }));

      await expect(service.remove(OWNER_ID, ITINERARY_ID)).resolves.toBeUndefined();
      expect(model.findOneAndDelete).toHaveBeenCalledWith({ _id: ITINERARY_ID, ownerUserId: OWNER_ID });
      expect(storageService.delete).not.toHaveBeenCalled();
    });

    it('returns 404 when nothing was deleted', async () => {
      model.findOneAndDelete.mockReturnValue(queryChain(null));

      await expect(service.remove(OWNER_ID, ITINERARY_ID)).rejects.toMatchObject({ status: 404 });
    });

    // GEN-10 / SCHEMA §9: with the administration module present, the delete and the closing
    // of the itinerary's reports run in one transaction.
    describe('with a report handler registered', () => {
      const session = {
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        abortTransaction: jest.fn(),
        inTransaction: jest.fn().mockReturnValue(true),
        endSession: jest.fn(),
      };
      const handler = jest.fn();

      beforeEach(() => {
        (model as Record<string, unknown>).db = {
          startSession: jest.fn().mockResolvedValue(session),
        };
        session.inTransaction.mockReturnValue(true);
        handler.mockResolvedValue(undefined);
        service.onContentRemoved(handler);
      });

      afterEach(() => {
        delete (model as Record<string, unknown>).db;
      });

      it('deletes in the transaction and hands the itinerary to the handler before the commit', async () => {
        const id = new Types.ObjectId(ITINERARY_ID);
        model.findOneAndDelete.mockReturnValue(queryChain({ _id: id, days: [] }));

        await service.remove(OWNER_ID, ITINERARY_ID);

        expect(model.findOneAndDelete).toHaveBeenCalledWith(
          { _id: ITINERARY_ID, ownerUserId: OWNER_ID },
          { session },
        );
        expect(handler).toHaveBeenCalledWith([{ type: 'ITINERARY', ids: [id] }], session);
        expect(handler.mock.invocationCallOrder[0]).toBeLessThan(
          session.commitTransaction.mock.invocationCallOrder[0],
        );
      });

      it('does not call the handler, and returns 404, when nothing was deleted', async () => {
        model.findOneAndDelete.mockReturnValue(queryChain(null));

        await expect(service.remove(OWNER_ID, ITINERARY_ID)).rejects.toMatchObject({ status: 404 });
        expect(handler).not.toHaveBeenCalled();
      });

      it('keeps the itinerary (no commit) when closing the reports fails', async () => {
        model.findOneAndDelete.mockReturnValue(
          queryChain({ _id: new Types.ObjectId(ITINERARY_ID), days: [] }),
        );
        handler.mockRejectedValue(new Error('reports down'));

        await expect(service.remove(OWNER_ID, ITINERARY_ID)).rejects.toThrow('reports down');
        expect(session.commitTransaction).not.toHaveBeenCalled();
        expect(storageService.delete).not.toHaveBeenCalled();
      });
    });

    it('returns 404 for a malformed id without querying', async () => {
      await expect(service.remove(OWNER_ID, 'bad')).rejects.toMatchObject({ status: 404 });
      expect(model.findOneAndDelete).not.toHaveBeenCalled();
    });

    it("deletes the files of every activity image (ITN-12)", async () => {
      model.findOneAndDelete.mockReturnValue(
        queryChain({
          _id: ITINERARY_ID,
          days: [
            { activities: [{ images: [{ storageKey: 'a.png' }, { storageKey: 'b.jpg' }] }] },
            { activities: [{ images: [] }, { images: [{ storageKey: 'c.png' }] }] },
          ],
        }),
      );

      await service.remove(OWNER_ID, ITINERARY_ID);

      expect(storageService.delete.mock.calls.map(([key]) => key)).toEqual(['a.png', 'b.jpg', 'c.png']);
    });

    it('still succeeds when a file cannot be deleted', async () => {
      model.findOneAndDelete.mockReturnValue(
        queryChain({ _id: ITINERARY_ID, days: [{ activities: [{ images: [{ storageKey: 'a.png' }] }] }] }),
      );
      storageService.delete.mockRejectedValue(new Error('disk error'));

      await expect(service.remove(OWNER_ID, ITINERARY_ID)).resolves.toBeUndefined();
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

  describe('findLinkSummary (BLG-13)', () => {
    it('returns id, owner, title and visibility, whatever the visibility', async () => {
      const chain = queryChain(
        stored({ ownerUserId: new Types.ObjectId(OWNER_ID) }),
      );
      model.findById.mockReturnValue(chain);

      await expect(service.findLinkSummary(ITINERARY_ID)).resolves.toEqual({
        id: ITINERARY_ID,
        ownerUserId: OWNER_ID,
        title: 'Cairo trip',
        visibility: Visibility.PRIVATE,
        isHidden: false,
      });
      expect(model.findById).toHaveBeenCalledWith(ITINERARY_ID);
      expect(chain.select).toHaveBeenCalledWith({
        ownerUserId: 1,
        title: 1,
        visibility: 1,
        'moderation.isHidden': 1,
      });
    });

    it('returns null for an unknown itinerary', async () => {
      model.findById.mockReturnValue(queryChain(null));
      await expect(service.findLinkSummary(ITINERARY_ID)).resolves.toBeNull();
    });

    it('returns null for a malformed id without querying', async () => {
      await expect(service.findLinkSummary('bad')).resolves.toBeNull();
      expect(model.findById).not.toHaveBeenCalled();
    });
  });

  describe('searchGroupHotels (ITN-25)', () => {
    const day = (cityId: string) => ({
      _id: new Types.ObjectId(),
      cityId,
      activities: [],
      budgetEntries: [],
    });
    const query = { fromDay: 3, guests: 2, rooms: 1, page: 1, limit: 10 };
    const page = { items: [], page: 1, limit: 10, total: 0 };

    beforeEach(() => {
      model.findOne.mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(
          stored({
            startDate: '2026-12-30',
            days: [day('cairo'), day('cairo'), day('luxor'), day('luxor'), day('cairo')],
            transportCosts: [],
          }),
        ),
      });
      hotelsService.searchHotels.mockResolvedValue(page);
    });

    it('searches the group city from its first day to the day after its last, across a year boundary', async () => {
      const result = await service.searchGroupHotels(OWNER_ID, ITINERARY_ID, query);

      expect(hotelsService.searchHotels).toHaveBeenCalledWith({
        cityId: 'luxor',
        checkInDate: '2027-01-01',
        checkOutDate: '2027-01-03',
        guests: 2,
        rooms: 1,
        page: 1,
        limit: 10,
      });
      expect(result).toEqual({
        cityId: 'luxor',
        fromDay: 3,
        toDay: 4,
        checkInDate: '2027-01-01',
        checkOutDate: '2027-01-03',
        ...page,
      });
    });

    it('rejects a day that does not start a city group without searching', async () => {
      await expect(
        service.searchGroupHotels(OWNER_ID, ITINERARY_ID, { ...query, fromDay: 4 }),
      ).rejects.toMatchObject({ status: 400, response: { code: 'VALIDATION_FAILED' } });
      expect(hotelsService.searchHotels).not.toHaveBeenCalled();
    });

    it("returns 404 for another user's itinerary without searching", async () => {
      model.findOne.mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(null),
      });

      await expect(
        service.searchGroupHotels(OWNER_ID, ITINERARY_ID, query),
      ).rejects.toMatchObject({ status: 404 });
      expect(hotelsService.searchHotels).not.toHaveBeenCalled();
    });
  });

  describe('getById (ITN-03)', () => {
    const findOneReturns =(doc: unknown) =>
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
        { cityId: 'cairo', fromDay: 1, toDay: 2, dayCount: 2, budgetSubtotals: [] },
        { cityId: 'dubai', fromDay: 3, toDay: 3, dayCount: 1, budgetSubtotals: [] },
        { cityId: 'cairo', fromDay: 4, toDay: 4, dayCount: 1, budgetSubtotals: [] },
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
          cost: null,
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
      model.exists.mockReturnValue(queryChain({ _id: ITINERARY_ID }));

      await expect(
        service.addDay(OWNER_ID, ITINERARY_ID, { cityId: 'cairo' }),
      ).rejects.toMatchObject({ status: 400, response: { details: { days: expect.any(Array) } } });
    });

    it('returns 404, not the day limit, when the itinerary was deleted meanwhile', async () => {
      model.findOne.mockReturnValue(queryChain(stored({ days: [] })));
      referenceDataService.findCityById.mockResolvedValue(city('cairo', 'EG'));
      model.findOneAndUpdate.mockReturnValue(queryChain(null));
      model.exists.mockReturnValue(queryChain(null));

      await expect(
        service.addDay(OWNER_ID, ITINERARY_ID, { cityId: 'cairo' }),
      ).rejects.toMatchObject({ status: 404, response: { code: 'NOT_FOUND' } });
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

    // The pipeline's first stage merges these into the matching day.
    const dayChanges = () =>
      model.findOneAndUpdate.mock.calls[0][1][0].$set.days.$map.in.$cond[1].$mergeObjects[1];

    it('sets only the supplied fields on that day, and prunes orphaned transport costs in the same write', async () => {
      const days = [storedDay('cairo', { _id: dayId })];
      model.findOne.mockReturnValue(queryChain(stored({ days })));
      model.findOneAndUpdate.mockReturnValue(
        queryChain(stored({ days: [{ ...days[0], notes: 'Museum' }] })),
      );

      const detail = await service.updateDay(OWNER_ID, ITINERARY_ID, dayId.toString(), {
        notes: 'Museum',
      });

      const [filter, pipeline, options] = model.findOneAndUpdate.mock.calls[0];
      expect(filter).toEqual({ _id: ITINERARY_ID, ownerUserId: OWNER_ID, 'days._id': dayId });
      expect(pipeline).toHaveLength(2);
      expect(pipeline[0].$set.days.$map.in.$cond[0]).toEqual({ $eq: ['$$day._id', dayId] });
      expect(dayChanges()).toEqual({ notes: { $literal: 'Museum' } });
      expect(pipeline[1].$set.transportCosts.$filter.cond).toEqual({
        $and: [
          { $in: ['$$cost.fromCityId', '$days.cityId'] },
          { $in: ['$$cost.toCityId', '$days.cityId'] },
          // ITN-16: a cost on a deleted day goes too; costs without a day keep the city rule only.
          {
            $or: [
              { $eq: [{ $ifNull: ['$$cost.dayId', null] }, null] },
              { $in: ['$$cost.dayId', '$days._id'] },
            ],
          },
        ],
      });
      expect(options).toEqual({ returnDocument: 'after', updatePipeline: true });
      expect(referenceDataService.findCityById).not.toHaveBeenCalled();
      expect(detail.days[0].notes).toBe('Museum');
    });

    it('clears blank notes to null', async () => {
      model.findOne.mockReturnValue(queryChain(stored({ days: [storedDay('cairo', { _id: dayId })] })));
      model.findOneAndUpdate.mockReturnValue(queryChain(stored({ days: [] })));

      await service.updateDay(OWNER_ID, ITINERARY_ID, dayId.toString(), { notes: '' });

      expect(dayChanges()).toEqual({ notes: { $literal: null } });
    });

    it('returns 404 when the day is removed between the check and the write', async () => {
      model.findOne.mockReturnValue(queryChain(stored({ days: [storedDay('cairo', { _id: dayId })] })));
      model.findOneAndUpdate.mockReturnValue(queryChain(null));

      await expect(
        service.updateDay(OWNER_ID, ITINERARY_ID, dayId.toString(), { notes: 'x' }),
      ).rejects.toMatchObject({ status: 404, response: { message: 'Day not found' } });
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

      expect(dayChanges()).toEqual({ cityId: { $literal: 'alexandria' } });
    });
  });

  describe('removeDay (ITN-07)', () => {
    const image = (storageKey: string) => ({
      _id: new Types.ObjectId(),
      storageKey,
      url: `/uploads/${storageKey}`,
    });
    // The update returns the document as it was before; the response is read afterwards.
    const arrangeRemoval = (before: unknown, after: unknown = stored({ days: [] })) => {
      model.findOneAndUpdate.mockReturnValue(queryChain(before));
      model.findOne.mockReturnValue(queryChain(after));
    };

    it('returns 404 for a malformed day id without querying', async () => {
      await expect(service.removeDay(OWNER_ID, ITINERARY_ID, 'bad')).rejects.toMatchObject({
        status: 404,
        response: { message: 'Day not found' },
      });
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('returns 404 for a malformed itinerary id without querying', async () => {
      await expect(
        service.removeDay(OWNER_ID, 'bad', new Types.ObjectId().toString()),
      ).rejects.toMatchObject({ status: 404, response: { message: 'Itinerary not found' } });
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('removes the day and prunes orphaned transport costs in one atomic pipeline update', async () => {
      const [first, middle, last] = [storedDay('cairo'), storedDay('cairo'), storedDay('dubai')];
      arrangeRemoval(
        stored({ days: [first, middle, last] }),
        stored({ days: [first, last], transportCosts: [] }),
      );

      const detail = await service.removeDay(OWNER_ID, ITINERARY_ID, middle._id.toString());

      const [filter, pipeline, options] = model.findOneAndUpdate.mock.calls[0];
      expect(filter).toEqual({ _id: ITINERARY_ID, ownerUserId: OWNER_ID, 'days._id': middle._id });
      expect(pipeline[0].$set.days.$filter.cond).toEqual({ $ne: ['$$day._id', middle._id] });
      // The prune stage runs after the day is gone, so it sees the remaining days only.
      expect(pipeline[1].$set.transportCosts.$filter.cond).toEqual({
        $and: [
          { $in: ['$$cost.fromCityId', '$days.cityId'] },
          { $in: ['$$cost.toCityId', '$days.cityId'] },
          // ITN-16: a cost on a deleted day goes too; costs without a day keep the city rule only.
          {
            $or: [
              { $eq: [{ $ifNull: ['$$cost.dayId', null] }, null] },
              { $in: ['$$cost.dayId', '$days._id'] },
            ],
          },
        ],
      });
      expect(options).toEqual({ returnDocument: 'before', updatePipeline: true });
      expect(model.findOne).toHaveBeenCalledWith({ _id: ITINERARY_ID, ownerUserId: OWNER_ID });
      expect(detail.days.map(({ id, dayNumber, date }) => ({ id, dayNumber, date }))).toEqual([
        { id: first._id.toString(), dayNumber: 1, date: '2026-12-01' },
        { id: last._id.toString(), dayNumber: 2, date: '2026-12-02' },
      ]);
    });

    it("returns 404 Itinerary not found when the itinerary is unknown or not the caller's", async () => {
      model.findOneAndUpdate.mockReturnValue(queryChain(null));
      model.exists.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });

      await expect(
        service.removeDay(OWNER_ID, ITINERARY_ID, new Types.ObjectId().toString()),
      ).rejects.toMatchObject({ status: 404, response: { message: 'Itinerary not found' } });
      expect(model.exists).toHaveBeenCalledWith({ _id: ITINERARY_ID, ownerUserId: OWNER_ID });
      expect(storageService.delete).not.toHaveBeenCalled();
    });

    it('returns 404 Day not found when the day is not there (or was already removed)', async () => {
      model.findOneAndUpdate.mockReturnValue(queryChain(null));
      model.exists.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ _id: new Types.ObjectId(ITINERARY_ID) }),
      });

      await expect(
        service.removeDay(OWNER_ID, ITINERARY_ID, new Types.ObjectId().toString()),
      ).rejects.toMatchObject({ status: 404, response: { message: 'Day not found' } });
      expect(storageService.delete).not.toHaveBeenCalled();
    });

    it("deletes exactly the image files the removed day had at write time (ITN-12)", async () => {
      const removed = storedDay('cairo', {
        activities: [
          { _id: new Types.ObjectId(), title: 'Giza', images: [image('gone.png'), image('just-added.png')] },
        ],
      });
      const kept = storedDay('cairo', {
        activities: [{ _id: new Types.ObjectId(), title: 'Walk', images: [image('kept.png')] }],
      });
      arrangeRemoval(stored({ days: [removed, kept] }), stored({ days: [kept] }));

      await service.removeDay(OWNER_ID, ITINERARY_ID, removed._id.toString());

      expect(model.findOneAndUpdate.mock.results[0].value.select).toHaveBeenCalledWith({
        'days._id': 1,
        'days.activities.images.storageKey': 1,
      });
      expect(storageService.delete.mock.calls).toEqual([['gone.png'], ['just-added.png']]);
    });
  });

  describe('reorderDays (ITN-08)', () => {
    const [cairo, alexandria, dubai] = [storedDay('cairo'), storedDay('alexandria'), storedDay('dubai')];
    const newOrder = [dubai._id.toString(), cairo._id.toString(), alexandria._id.toString()];

    it('returns 404 for a malformed itinerary id without querying', async () => {
      await expect(
        service.reorderDays(OWNER_ID, 'bad', { dayIds: newOrder }),
      ).rejects.toMatchObject({ status: 404 });
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('rebuilds the days in the new order in one update, only if the ids match exactly', async () => {
      model.findOneAndUpdate.mockReturnValue(
        queryChain(stored({ days: [dubai, cairo, alexandria], transportCosts: [] })),
      );

      const detail = await service.reorderDays(OWNER_ID, ITINERARY_ID, { dayIds: newOrder });

      const [filter, pipeline, options] = model.findOneAndUpdate.mock.calls[0];
      const ids = newOrder.map((id) => new Types.ObjectId(id));
      expect(filter).toEqual({
        _id: ITINERARY_ID,
        ownerUserId: OWNER_ID,
        $expr: {
          $and: [
            { $eq: [{ $size: '$days' }, 3] },
            { $setEquals: ['$days._id', ids] },
          ],
        },
      });
      expect(Array.isArray(pipeline)).toBe(true);
      expect(pipeline[0].$set.days.$map.input).toEqual(ids);
      expect(options).toMatchObject({ returnDocument: 'after', updatePipeline: true });
      expect(detail.days.map(({ cityId, dayNumber, date }) => ({ cityId, dayNumber, date }))).toEqual([
        { cityId: 'dubai', dayNumber: 1, date: '2026-12-01' },
        { cityId: 'cairo', dayNumber: 2, date: '2026-12-02' },
        { cityId: 'alexandria', dayNumber: 3, date: '2026-12-03' },
      ]);
    });

    it("rejects a list that is not exactly the itinerary's days", async () => {
      model.findOneAndUpdate.mockReturnValue(queryChain(null));
      model.exists.mockReturnValue({ exec: jest.fn().mockResolvedValue({ _id: ITINERARY_ID }) });

      await expect(
        service.reorderDays(OWNER_ID, ITINERARY_ID, { dayIds: newOrder.slice(0, 2) }),
      ).rejects.toMatchObject({
        status: 400,
        response: {
          code: 'VALIDATION_FAILED',
          details: { dayIds: ['dayIds must list every day of the itinerary exactly once'] },
        },
      });
      expect(model.exists).toHaveBeenCalledWith({ _id: ITINERARY_ID, ownerUserId: OWNER_ID });
    });

    it("returns 404 when the itinerary is unknown or not the caller's", async () => {
      model.findOneAndUpdate.mockReturnValue(queryChain(null));
      model.exists.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });

      await expect(
        service.reorderDays(OWNER_ID, ITINERARY_ID, { dayIds: newOrder }),
      ).rejects.toMatchObject({ status: 404, response: { message: 'Itinerary not found' } });
    });
  });

  describe('city groups (ITN-09)', () => {
    const entry = (amountMinor: number, currency: string) => ({
      _id: new Types.ObjectId(),
      category: 'FOOD',
      amountMinor,
      currency,
    });

    it('gives each group its day count and a budget subtotal per currency', async () => {
      model.findOne.mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(
          stored({
            days: [
              storedDay('cairo', { budgetEntries: [entry(30000, 'EGP'), entry(1000, 'USD')] }),
              storedDay('cairo', { budgetEntries: [entry(50000, 'EGP')] }),
              storedDay('dubai', { budgetEntries: [entry(18000, 'AED')] }),
              storedDay('cairo'),
            ],
            transportCosts: [
              {
                _id: new Types.ObjectId(),
                fromCityId: 'cairo',
                toCityId: 'dubai',
                amountMinor: 18000,
                currency: 'USD',
              },
            ],
          }),
        ),
      });

      const detail = await service.getById(OWNER_ID, ITINERARY_ID);

      expect(detail.cityGroups).toEqual([
        {
          cityId: 'cairo',
          fromDay: 1,
          toDay: 2,
          dayCount: 2,
          budgetSubtotals: [
            { currency: 'EGP', amountMinor: 80000 },
            { currency: 'USD', amountMinor: 1000 },
          ],
        },
        {
          cityId: 'dubai',
          fromDay: 3,
          toDay: 3,
          dayCount: 1,
          budgetSubtotals: [{ currency: 'AED', amountMinor: 18000 }],
        },
        { cityId: 'cairo', fromDay: 4, toDay: 4, dayCount: 1, budgetSubtotals: [] },
      ]);
    });

    it('returns no groups for an itinerary without days', async () => {
      model.findOne.mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(stored({ days: [] })),
      });

      expect((await service.getById(OWNER_ID, ITINERARY_ID)).cityGroups).toEqual([]);
    });

    it('counts activity costs in the subtotal (ITN-10)', async () => {
      model.findOne.mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(
          stored({
            days: [
              storedDay('cairo', {
                budgetEntries: [entry(30000, 'EGP')],
                activities: [
                  { _id: new Types.ObjectId(), title: 'Giza', cost: { amountMinor: 70000, currency: 'EGP' }, images: [] },
                  { _id: new Types.ObjectId(), title: 'Walk', cost: null, images: [] },
                  { _id: new Types.ObjectId(), title: 'Show', cost: { amountMinor: 1500, currency: 'USD' }, images: [] },
                ],
              }),
            ],
          }),
        ),
      });

      const [group] = (await service.getById(OWNER_ID, ITINERARY_ID)).cityGroups;

      expect(group.budgetSubtotals).toEqual([
        { currency: 'EGP', amountMinor: 100000 },
        { currency: 'USD', amountMinor: 1500 },
      ]);
    });
  });

  describe('activities (ITN-10)', () => {
    const dayId = new Types.ObjectId();
    const activityId = new Types.ObjectId();
    const activity = (extra: Record<string, unknown> = {}) => ({
      _id: activityId,
      title: 'Giza Pyramids',
      description: null,
      attractionId: null,
      startTime: null,
      cost: null,
      images: [],
      ...extra,
    });

    describe('addActivity', () => {
      it('returns 404 for a malformed day id without querying', async () => {
        await expect(
          service.addActivity(OWNER_ID, ITINERARY_ID, 'bad', { title: 'Giza' }),
        ).rejects.toMatchObject({ status: 404, response: { message: 'Day not found' } });
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
      });

      it('returns 404 for a malformed itinerary id without querying', async () => {
        await expect(
          service.addActivity(OWNER_ID, 'bad', dayId.toString(), { title: 'Giza' }),
        ).rejects.toMatchObject({ status: 404, response: { message: 'Itinerary not found' } });
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
      });

      it('pushes the activity onto the day only while it has fewer than 30', async () => {
        model.findOneAndUpdate.mockImplementation((_filter, update) =>
          queryChain(
            stored({
              days: [storedDay('cairo', { _id: dayId, activities: [update.$push['days.$.activities']] })],
            }),
          ),
        );

        const detail = await service.addActivity(OWNER_ID, ITINERARY_ID, dayId.toString(), {
          title: 'Giza Pyramids',
          description: 'Guided tour',
          startTime: '09:00',
          cost: { amountMinor: 70000, currency: 'EGP' },
        });

        const [filter, update, options] = model.findOneAndUpdate.mock.calls[0];
        expect(filter).toEqual({
          _id: ITINERARY_ID,
          ownerUserId: OWNER_ID,
          days: { $elemMatch: { _id: dayId, 'activities.29': { $exists: false } } },
        });
        expect(update.$push['days.$.activities']).toEqual({
          _id: expect.any(Types.ObjectId),
          title: 'Giza Pyramids',
          description: 'Guided tour',
          attractionId: null,
          startTime: '09:00',
          cost: { amountMinor: 70000, currency: 'EGP' },
          images: [],
        });
        expect(options).toEqual({ returnDocument: 'after', runValidators: true });
        expect(detail.days[0].activities[0]).toMatchObject({
          title: 'Giza Pyramids',
          startTime: '09:00',
          cost: { amountMinor: 70000, currency: 'EGP' },
        });
      });

      it('rejects a cost in an unsupported currency without writing (GEN-12)', async () => {
        referenceDataService.isSupportedCurrency.mockResolvedValue(false);

        await expect(
          service.addActivity(OWNER_ID, ITINERARY_ID, dayId.toString(), {
            title: 'Show',
            cost: { amountMinor: 100, currency: 'ZZZ' },
          }),
        ).rejects.toMatchObject({
          status: 400,
          response: { details: { 'cost.currency': ['Unsupported currency: ZZZ'] } },
        });
        expect(referenceDataService.isSupportedCurrency).toHaveBeenCalledWith('ZZZ');
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
      });

      it('skips the currency lookup when there is no cost', async () => {
        model.findOneAndUpdate.mockReturnValue(queryChain(stored({ days: [] })));

        await service.addActivity(OWNER_ID, ITINERARY_ID, dayId.toString(), { title: 'Walk' });

        expect(referenceDataService.isSupportedCurrency).not.toHaveBeenCalled();
      });

      it('stores missing optional fields as null', async () => {
        model.findOneAndUpdate.mockReturnValue(queryChain(stored({ days: [] })));

        await service.addActivity(OWNER_ID, ITINERARY_ID, dayId.toString(), {
          title: 'Walk',
          description: '',
        });

        expect(model.findOneAndUpdate.mock.calls[0][1].$push['days.$.activities']).toMatchObject({
          description: null,
          startTime: null,
          cost: null,
        });
      });

      it('rejects a 31st activity', async () => {
        model.findOneAndUpdate.mockReturnValue(queryChain(null));
        model.findOne.mockReturnValue(queryChain(stored({ days: [storedDay('cairo', { _id: dayId })] })));

        await expect(
          service.addActivity(OWNER_ID, ITINERARY_ID, dayId.toString(), { title: 'Too many' }),
        ).rejects.toMatchObject({
          status: 400,
          response: { details: { activities: ['A day can have at most 30 activities'] } },
        });
      });

      it('returns 404 for a day that is not in the itinerary', async () => {
        model.findOneAndUpdate.mockReturnValue(queryChain(null));
        model.findOne.mockReturnValue(queryChain(stored({ days: [storedDay('cairo')] })));

        await expect(
          service.addActivity(OWNER_ID, ITINERARY_ID, dayId.toString(), { title: 'Giza' }),
        ).rejects.toMatchObject({ status: 404, response: { message: 'Day not found' } });
      });

      it("returns 404 when the itinerary is unknown or not the caller's", async () => {
        model.findOneAndUpdate.mockReturnValue(queryChain(null));
        model.findOne.mockReturnValue(queryChain(null));

        await expect(
          service.addActivity(OWNER_ID, ITINERARY_ID, dayId.toString(), { title: 'Giza' }),
        ).rejects.toMatchObject({ status: 404, response: { message: 'Itinerary not found' } });
        expect(model.findOne).toHaveBeenCalledWith({ _id: ITINERARY_ID, ownerUserId: OWNER_ID });
      });
    });

    describe('updateActivity', () => {
      it('returns 404 for a malformed activity id without querying', async () => {
        await expect(service.updateActivity(OWNER_ID, 'bad', { title: 'x' })).rejects.toMatchObject({
          status: 404,
          response: { message: 'Activity not found' },
        });
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
      });

      it("sets only the supplied fields on the caller's activity", async () => {
        model.findOneAndUpdate.mockReturnValue(
          queryChain(stored({ days: [storedDay('cairo', { activities: [activity({ title: 'Renamed' })] })] })),
        );

        const detail = await service.updateActivity(OWNER_ID, activityId.toString(), {
          title: 'Renamed',
          startTime: '10:30',
        });

        expect(model.findOneAndUpdate).toHaveBeenCalledWith(
          { ownerUserId: OWNER_ID, 'days.activities._id': activityId },
          {
            $set: {
              'days.$[d].activities.$[a].title': 'Renamed',
              'days.$[d].activities.$[a].startTime': '10:30',
            },
          },
          {
            arrayFilters: [{ 'd.activities._id': activityId }, { 'a._id': activityId }],
            returnDocument: 'after',
            runValidators: true,
          },
        );
        expect(detail.days[0].activities[0].title).toBe('Renamed');
      });

      it('clears description, time and cost when they are sent as null or empty', async () => {
        model.findOneAndUpdate.mockReturnValue(queryChain(stored({ days: [] })));

        await service.updateActivity(OWNER_ID, activityId.toString(), {
          description: '',
          startTime: null,
          cost: null,
        });

        expect(model.findOneAndUpdate.mock.calls[0][1]).toEqual({
          $set: {
            'days.$[d].activities.$[a].description': null,
            'days.$[d].activities.$[a].startTime': null,
            'days.$[d].activities.$[a].cost': null,
          },
        });
      });

      it("returns 404 when the activity is unknown or not the caller's", async () => {
        model.findOneAndUpdate.mockReturnValue(queryChain(null));

        await expect(
          service.updateActivity(OWNER_ID, activityId.toString(), { title: 'x' }),
        ).rejects.toMatchObject({ status: 404, response: { message: 'Activity not found' } });
      });

      it('rejects a new cost in an unsupported currency without writing (GEN-12)', async () => {
        referenceDataService.isSupportedCurrency.mockResolvedValue(false);

        await expect(
          service.updateActivity(OWNER_ID, activityId.toString(), {
            cost: { amountMinor: 100, currency: 'ZZZ' },
          }),
        ).rejects.toMatchObject({
          status: 400,
          response: { details: { 'cost.currency': ['Unsupported currency: ZZZ'] } },
        });
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
      });
    });

    describe('removeActivity', () => {
      it('returns 404 for a malformed activity id without querying', async () => {
        await expect(service.removeActivity(OWNER_ID, 'bad')).rejects.toMatchObject({ status: 404 });
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
      });

      it("pulls the activity from the caller's itinerary in one write and returns the result", async () => {
        model.findOneAndUpdate.mockReturnValue(
          queryChain(stored({ days: [storedDay('cairo', { activities: [activity()] })] })),
        );
        model.findOne.mockReturnValue(queryChain(stored({ days: [storedDay('cairo')] })));

        const detail = await service.removeActivity(OWNER_ID, activityId.toString());

        expect(model.findOneAndUpdate).toHaveBeenCalledWith(
          { ownerUserId: OWNER_ID, 'days.activities._id': activityId },
          { $pull: { 'days.$.activities': { _id: activityId } } },
          { returnDocument: 'before' },
        );
        expect(model.findOne).toHaveBeenCalledWith({ _id: ITINERARY_ID, ownerUserId: OWNER_ID });
        expect(detail.days[0].activities).toEqual([]);
        expect(storageService.delete).not.toHaveBeenCalled();
      });

      it("returns 404 when the activity is unknown or not the caller's", async () => {
        model.findOneAndUpdate.mockReturnValue(queryChain(null));

        await expect(
          service.removeActivity(OWNER_ID, activityId.toString()),
        ).rejects.toMatchObject({ status: 404, response: { message: 'Activity not found' } });
        expect(storageService.delete).not.toHaveBeenCalled();
      });

      it("deletes exactly the image files the activity had at write time (ITN-12, SCHEMA.md §10.2)", async () => {
        model.findOneAndUpdate.mockReturnValue(
          queryChain(
            stored({
              days: [
                storedDay('cairo', {
                  activities: [
                    activity({ images: [{ storageKey: 'a.png' }, { storageKey: 'b.png' }] }),
                    { _id: new Types.ObjectId(), images: [{ storageKey: 'other.png' }] },
                  ],
                }),
              ],
            }),
          ),
        );
        model.findOne.mockReturnValue(queryChain(stored({ days: [storedDay('cairo')] })));

        await service.removeActivity(OWNER_ID, activityId.toString());

        expect(storageService.delete.mock.calls).toEqual([['a.png'], ['b.png']]);
      });
    });
  });

  describe('activity images (ITN-12)', () => {
    const activityId = new Types.ObjectId();
    const imageId = new Types.ObjectId();
    const file = { buffer: Buffer.from('png') };
    const uploadedAt = new Date('2026-11-08T00:00:00.000Z');
    const savedImage = {
      url: '/uploads/new.png',
      storageKey: 'new.png',
      mimeType: 'image/png',
      sizeBytes: 3,
      uploadedAt,
    };
    const withImages = (images: unknown[]) =>
      stored({
        days: [storedDay('cairo', { activities: [{ _id: activityId, title: 'Giza', images }] })],
      });

    describe('addActivityImage', () => {
      it('returns 404 for a malformed activity id without uploading', async () => {
        await expect(service.addActivityImage(OWNER_ID, 'bad', file)).rejects.toMatchObject({
          status: 404,
          response: { message: 'Activity not found' },
        });
        expect(imageUploadService.processUpload).not.toHaveBeenCalled();
      });

      it("returns 404 for an unknown or someone else's activity without uploading", async () => {
        model.findOne.mockReturnValue(queryChain(null));

        await expect(
          service.addActivityImage(OWNER_ID, activityId.toString(), file),
        ).rejects.toMatchObject({ status: 404 });
        expect(model.findOne).toHaveBeenCalledWith({ ownerUserId: OWNER_ID, 'days.activities._id': activityId });
        expect(imageUploadService.processUpload).not.toHaveBeenCalled();
      });

      it('passes the current image count to the shared GEN-08 check', async () => {
        model.findOne.mockReturnValue(queryChain(withImages([{ _id: new Types.ObjectId() }, { _id: new Types.ObjectId() }])));
        imageUploadService.processUpload.mockRejectedValue(new Error('rejected by GEN-08'));

        await expect(
          service.addActivityImage(OWNER_ID, activityId.toString(), file),
        ).rejects.toThrow('rejected by GEN-08');
        expect(imageUploadService.processUpload).toHaveBeenCalledWith(file, 2);
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
      });

      it('pushes the saved image while the activity has fewer than 5', async () => {
        model.findOne.mockReturnValue(queryChain(withImages([])));
        imageUploadService.processUpload.mockResolvedValue(savedImage);
        model.findOneAndUpdate.mockImplementation((_filter, update) =>
          queryChain(withImages([update.$push['days.$[d].activities.$[a].images']])),
        );

        const detail = await service.addActivityImage(OWNER_ID, activityId.toString(), file);

        const [filter, update, options] = model.findOneAndUpdate.mock.calls[0];
        expect(filter).toEqual({
          ownerUserId: OWNER_ID,
          'days.activities': { $elemMatch: { _id: activityId, 'images.4': { $exists: false } } },
        });
        expect(update.$push['days.$[d].activities.$[a].images']).toEqual({
          _id: expect.any(Types.ObjectId),
          ...savedImage,
        });
        expect(options).toEqual({
          arrayFilters: [{ 'd.activities._id': activityId }, { 'a._id': activityId }],
          returnDocument: 'after',
          runValidators: true,
        });
        expect(detail.days[0].activities[0].images).toEqual([
          { id: expect.any(String), url: '/uploads/new.png', mimeType: 'image/png', sizeBytes: 3, uploadedAt },
        ]);
        expect(storageService.delete).not.toHaveBeenCalled();
      });

      it('deletes the saved file and reports the limit when a concurrent upload filled the last slot', async () => {
        model.findOne.mockReturnValue(queryChain(withImages([])));
        imageUploadService.processUpload.mockResolvedValue(savedImage);
        model.findOneAndUpdate.mockReturnValue(queryChain(null));
        model.exists.mockReturnValue({ exec: jest.fn().mockResolvedValue({ _id: ITINERARY_ID }) });

        await expect(
          service.addActivityImage(OWNER_ID, activityId.toString(), file),
        ).rejects.toMatchObject({ status: 400, response: { code: 'IMAGE_LIMIT_REACHED' } });
        expect(storageService.delete).toHaveBeenCalledWith('new.png');
      });

      it('deletes the saved file and returns 404 when the activity was deleted meanwhile', async () => {
        model.findOne.mockReturnValue(queryChain(withImages([])));
        imageUploadService.processUpload.mockResolvedValue(savedImage);
        model.findOneAndUpdate.mockReturnValue(queryChain(null));
        model.exists.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });

        await expect(
          service.addActivityImage(OWNER_ID, activityId.toString(), file),
        ).rejects.toMatchObject({ status: 404 });
        expect(storageService.delete).toHaveBeenCalledWith('new.png');
      });

      it('deletes the saved file when the database write fails', async () => {
        model.findOne.mockReturnValue(queryChain(withImages([])));
        imageUploadService.processUpload.mockResolvedValue(savedImage);
        model.findOneAndUpdate.mockReturnValue({
          lean: jest.fn().mockReturnThis(),
          exec: jest.fn().mockRejectedValue(new Error('db down')),
        });

        await expect(
          service.addActivityImage(OWNER_ID, activityId.toString(), file),
        ).rejects.toThrow('db down');
        expect(storageService.delete).toHaveBeenCalledWith('new.png');
      });
    });

    describe('removeActivityImage', () => {
      it('returns 404 for a malformed activity or image id without querying', async () => {
        await expect(
          service.removeActivityImage(OWNER_ID, 'bad', imageId.toString()),
        ).rejects.toMatchObject({ status: 404, response: { message: 'Activity not found' } });
        await expect(
          service.removeActivityImage(OWNER_ID, activityId.toString(), 'bad'),
        ).rejects.toMatchObject({ status: 404, response: { message: 'Image not found' } });
        expect(model.findOne).not.toHaveBeenCalled();
      });

      it("returns 404 for an unknown or someone else's activity", async () => {
        model.findOne.mockReturnValue(queryChain(null));

        await expect(
          service.removeActivityImage(OWNER_ID, activityId.toString(), imageId.toString()),
        ).rejects.toMatchObject({ status: 404, response: { message: 'Activity not found' } });
      });

      it('returns 404 for an image that is not on the activity, without writing', async () => {
        model.findOne.mockReturnValue(queryChain(withImages([{ _id: new Types.ObjectId(), storageKey: 'x.png' }])));

        await expect(
          service.removeActivityImage(OWNER_ID, activityId.toString(), imageId.toString()),
        ).rejects.toMatchObject({ status: 404, response: { message: 'Image not found' } });
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
      });

      it('pulls the image from that activity and deletes its file', async () => {
        model.findOne.mockReturnValue(queryChain(withImages([{ _id: imageId, storageKey: 'old.png' }])));
        model.findOneAndUpdate.mockReturnValue(queryChain(withImages([])));

        const detail = await service.removeActivityImage(
          OWNER_ID,
          activityId.toString(),
          imageId.toString(),
        );

        expect(model.findOneAndUpdate).toHaveBeenCalledWith(
          {
            ownerUserId: OWNER_ID,
            'days.activities': { $elemMatch: { _id: activityId, 'images._id': imageId } },
          },
          { $pull: { 'days.$[d].activities.$[a].images': { _id: imageId } } },
          {
            arrayFilters: [{ 'd.activities._id': activityId }, { 'a._id': activityId }],
            returnDocument: 'after',
          },
        );
        expect(storageService.delete).toHaveBeenCalledWith('old.png');
        expect(detail.days[0].activities[0].images).toEqual([]);
      });

      it('returns 404 and keeps the file when a concurrent request removed the image first', async () => {
        model.findOne.mockReturnValue(queryChain(withImages([{ _id: imageId, storageKey: 'old.png' }])));
        model.findOneAndUpdate.mockReturnValue(queryChain(null));

        await expect(
          service.removeActivityImage(OWNER_ID, activityId.toString(), imageId.toString()),
        ).rejects.toMatchObject({ status: 404, response: { message: 'Image not found' } });
        expect(storageService.delete).not.toHaveBeenCalled();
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
      // The day and both cities are re-checked in the write, and the per-itinerary cap applies.
      expect(filter).toEqual({
        _id: ITINERARY_ID,
        ownerUserId: OWNER_ID,
        'days._id': dayId,
        'days.cityId': { $all: ['cairo', 'alexandria'] },
        'transportCosts.99': { $exists: false },
      });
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
      expect(filter).toEqual({
        'transportCosts._id': costId.toString(),
        ownerUserId: OWNER_ID,
        'days._id': dayId,
        'days.cityId': { $all: ['cairo', 'alexandria'] },
      });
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

    it('add and update: reject an unsupported currency on its field (GEN-12)', async () => {
      model.findOne.mockReturnValue(queryChain(context()));
      referenceDataService.isSupportedCurrency.mockResolvedValue(false);

      await expect(
        service.addTransportCost(OWNER_ID, ITINERARY_ID, { ...dto, currency: 'ZZZ' }),
      ).rejects.toMatchObject({ status: 400, response: { details: { currency: expect.any(Array) } } });
      await expect(
        service.updateTransportCost(OWNER_ID, costId.toString(), { currency: 'ZZZ' }),
      ).rejects.toMatchObject({ status: 400, response: { details: { currency: expect.any(Array) } } });
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('update: does not look up the currency when it is not being changed', async () => {
      model.findOne.mockReturnValue(queryChain(context()));
      model.findOneAndUpdate.mockReturnValue(queryChain(context()));

      await service.updateTransportCost(OWNER_ID, costId.toString(), { amountMinor: 1 });

      expect(referenceDataService.isSupportedCurrency).not.toHaveBeenCalled();
    });

    it('add: reports the per-itinerary limit when the itinerary is full', async () => {
      const full = stored({
        ...context(),
        transportCosts: Array.from({ length: 100 }, () => ({
          _id: new Types.ObjectId(),
          fromCityId: 'cairo',
          toCityId: 'alexandria',
          dayId,
          amountMinor: 1,
          currency: 'EGP',
        })),
      });
      model.findOne.mockReturnValue(queryChain(full));
      model.findOneAndUpdate.mockReturnValue(queryChain(null));

      await expect(
        service.addTransportCost(OWNER_ID, ITINERARY_ID, dto),
      ).rejects.toMatchObject({ status: 400, response: { details: { transportCosts: expect.any(Array) } } });
    });

    it('add: asks to retry when the day was deleted between the check and the write', async () => {
      model.findOne
        .mockReturnValueOnce(queryChain(context()))
        .mockReturnValueOnce(queryChain(stored({ ...context(), days: [storedDay('alexandria')] })));
      model.findOneAndUpdate.mockReturnValue(queryChain(null));

      await expect(
        service.addTransportCost(OWNER_ID, ITINERARY_ID, dto),
      ).rejects.toMatchObject({ status: 400, response: { details: { dayId: expect.any(Array) } } });
    });

    it('update: 404 when the cost was deleted between the check and the write', async () => {
      model.findOne.mockReturnValue(queryChain(context()));
      model.findOneAndUpdate.mockReturnValue(queryChain(null));
      model.exists.mockReturnValue(queryChain(null));

      await expect(
        service.updateTransportCost(OWNER_ID, costId.toString(), { amountMinor: 1 }),
      ).rejects.toMatchObject({ status: 404 });
    });
  });

  describe('exportPdf (ITN-28)', () => {
    const findOneReturns = (doc: unknown) =>
      model.findOne.mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(doc),
      });

    const day = (cityId: string) => ({
      _id: new Types.ObjectId(),
      cityId,
      activities: [],
      budgetEntries: [],
    });

    it('returns 404 for a malformed id without querying', async () => {
      await expect(service.exportPdf(OWNER_ID, 'bad')).rejects.toMatchObject({
        status: 404,
      });
      expect(model.findOne).not.toHaveBeenCalled();
    });

    it("returns 404 when the itinerary is unknown or not the caller's, without rendering", async () => {
      findOneReturns(null);

      await expect(service.exportPdf(OWNER_ID, ITINERARY_ID)).rejects.toMatchObject({
        status: 404,
        response: { code: 'NOT_FOUND' },
      });
      expect(model.findOne).toHaveBeenCalledWith({
        _id: ITINERARY_ID,
        ownerUserId: OWNER_ID,
      });
      expect(referenceDataService.findCityNamesByIds).not.toHaveBeenCalled();
    });

    it('looks up every city and country name once and returns a named PDF', async () => {
      findOneReturns(
        stored({
          title: 'Cairo & Dubai',
          countryIds: ['EG', 'AE'],
          days: [day('cairo'), day('cairo'), day('dubai')],
          transportCosts: [
            {
              _id: new Types.ObjectId(),
              fromCityId: 'alexandria',
              toCityId: 'dubai',
              amountMinor: 100,
              currency: 'EGP',
            },
          ],
        }),
      );
      referenceDataService.findCityNamesByIds.mockResolvedValue(
        new Map([['cairo', 'Cairo']]),
      );
      referenceDataService.findCountryNamesByIds.mockResolvedValue(
        new Map([['EG', 'Egypt']]),
      );

      const { fileName, pdf } = await service.exportPdf(OWNER_ID, ITINERARY_ID);

      expect(fileName).toBe('cairo-dubai.pdf');
      expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(referenceDataService.findCityNamesByIds).toHaveBeenCalledTimes(1);
      expect(referenceDataService.findCityNamesByIds).toHaveBeenCalledWith([
        'cairo',
        'dubai',
        'alexandria',
      ]);
      expect(referenceDataService.findCountryNamesByIds).toHaveBeenCalledWith([
        'EG',
        'AE',
      ]);
    });
  });

  describe('budget entries (ITN-14)', () => {
    const dayId = new Types.ObjectId();
    const entryId = new Types.ObjectId();
    const entry = (extra: Record<string, unknown> = {}) => ({
      _id: entryId,
      category: 'FOOD',
      description: 'Koshary',
      amountMinor: 30000,
      currency: 'EGP',
      ...extra,
    });
    const valid = { category: 'FOOD' as const, amountMinor: 30000, currency: 'EGP' };

    describe('addBudgetEntry', () => {
      it('returns 404 for a malformed day or itinerary id without writing', async () => {
        await expect(
          service.addBudgetEntry(OWNER_ID, ITINERARY_ID, 'bad', valid),
        ).rejects.toMatchObject({ status: 404, response: { message: 'Day not found' } });
        await expect(
          service.addBudgetEntry(OWNER_ID, 'bad', dayId.toString(), valid),
        ).rejects.toMatchObject({ status: 404, response: { message: 'Itinerary not found' } });
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
      });

      it('rejects an unsupported currency without writing', async () => {
        referenceDataService.isSupportedCurrency.mockResolvedValue(false);

        await expect(
          service.addBudgetEntry(OWNER_ID, ITINERARY_ID, dayId.toString(), { ...valid, currency: 'XYZ' }),
        ).rejects.toMatchObject({
          status: 400,
          response: { details: { currency: ['Unsupported currency: XYZ'] } },
        });
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
      });

      it('pushes the entry onto the day only while it has fewer than 30', async () => {
        model.findOneAndUpdate.mockImplementation((_filter, update) =>
          queryChain(
            stored({ days: [storedDay('cairo', { _id: dayId, budgetEntries: [update.$push['days.$.budgetEntries']] })] }),
          ),
        );

        const detail = await service.addBudgetEntry(OWNER_ID, ITINERARY_ID, dayId.toString(), {
          ...valid,
          description: 'Koshary',
        });

        const [filter, update, options] = model.findOneAndUpdate.mock.calls[0];
        expect(filter).toEqual({
          _id: ITINERARY_ID,
          ownerUserId: OWNER_ID,
          days: { $elemMatch: { _id: dayId, 'budgetEntries.29': { $exists: false } } },
        });
        expect(update.$push['days.$.budgetEntries']).toEqual({
          _id: expect.any(Types.ObjectId),
          category: 'FOOD',
          description: 'Koshary',
          amountMinor: 30000,
          currency: 'EGP',
        });
        expect(options).toEqual({ returnDocument: 'after', runValidators: true });
        expect(detail.days[0].budgetEntries).toEqual([
          {
            id: expect.any(String),
            category: 'FOOD',
            description: 'Koshary',
            amountMinor: 30000,
            currency: 'EGP',
          },
        ]);
      });

      it('stores a blank description as null', async () => {
        model.findOneAndUpdate.mockReturnValue(queryChain(stored({ days: [] })));

        await service.addBudgetEntry(OWNER_ID, ITINERARY_ID, dayId.toString(), {
          ...valid,
          description: '',
        });

        expect(model.findOneAndUpdate.mock.calls[0][1].$push['days.$.budgetEntries'].description).toBeNull();
      });

      it('rejects a 31st entry', async () => {
        model.findOneAndUpdate.mockReturnValue(queryChain(null));
        model.findOne.mockReturnValue(queryChain(stored({ days: [storedDay('cairo', { _id: dayId })] })));

        await expect(
          service.addBudgetEntry(OWNER_ID, ITINERARY_ID, dayId.toString(), valid),
        ).rejects.toMatchObject({
          status: 400,
          response: { details: { budgetEntries: ['A day can have at most 30 budget entries'] } },
        });
      });

      it('returns 404 for a day that is not in the itinerary', async () => {
        model.findOneAndUpdate.mockReturnValue(queryChain(null));
        model.findOne.mockReturnValue(queryChain(stored({ days: [storedDay('cairo')] })));

        await expect(
          service.addBudgetEntry(OWNER_ID, ITINERARY_ID, dayId.toString(), valid),
        ).rejects.toMatchObject({ status: 404, response: { message: 'Day not found' } });
      });

      it("returns 404 when the itinerary is unknown or not the caller's", async () => {
        model.findOneAndUpdate.mockReturnValue(queryChain(null));
        model.findOne.mockReturnValue(queryChain(null));

        await expect(
          service.addBudgetEntry(OWNER_ID, ITINERARY_ID, dayId.toString(), valid),
        ).rejects.toMatchObject({ status: 404, response: { message: 'Itinerary not found' } });
        expect(model.findOne).toHaveBeenCalledWith({ _id: ITINERARY_ID, ownerUserId: OWNER_ID });
      });
    });

    describe('updateBudgetEntry', () => {
      it('returns 404 for a malformed entry id without writing', async () => {
        await expect(
          service.updateBudgetEntry(OWNER_ID, 'bad', { amountMinor: 1 }),
        ).rejects.toMatchObject({ status: 404, response: { message: 'Budget entry not found' } });
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
      });

      it('rejects an unsupported currency without writing', async () => {
        referenceDataService.isSupportedCurrency.mockResolvedValue(false);

        await expect(
          service.updateBudgetEntry(OWNER_ID, entryId.toString(), { currency: 'XYZ' }),
        ).rejects.toMatchObject({ status: 400 });
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
      });

      it("sets only the supplied fields on the caller's entry", async () => {
        model.findOneAndUpdate.mockReturnValue(
          queryChain(stored({ days: [storedDay('cairo', { budgetEntries: [entry({ amountMinor: 45000 })] })] })),
        );

        const detail = await service.updateBudgetEntry(OWNER_ID, entryId.toString(), {
          amountMinor: 45000,
          category: 'ACCOMMODATION',
        });

        expect(model.findOneAndUpdate).toHaveBeenCalledWith(
          { ownerUserId: OWNER_ID, 'days.budgetEntries._id': entryId },
          {
            $set: {
              'days.$[d].budgetEntries.$[b].category': 'ACCOMMODATION',
              'days.$[d].budgetEntries.$[b].amountMinor': 45000,
            },
          },
          {
            arrayFilters: [{ 'd.budgetEntries._id': entryId }, { 'b._id': entryId }],
            returnDocument: 'after',
            runValidators: true,
          },
        );
        expect(referenceDataService.isSupportedCurrency).not.toHaveBeenCalled();
        expect(detail.days[0].budgetEntries[0].amountMinor).toBe(45000);
      });

      it('clears the description when it is sent as null or empty', async () => {
        model.findOneAndUpdate.mockReturnValue(queryChain(stored({ days: [] })));

        await service.updateBudgetEntry(OWNER_ID, entryId.toString(), { description: null });
        await service.updateBudgetEntry(OWNER_ID, entryId.toString(), { description: '' });

        for (const [, update] of model.findOneAndUpdate.mock.calls) {
          expect(update).toEqual({ $set: { 'days.$[d].budgetEntries.$[b].description': null } });
        }
      });

      it("returns 404 when the entry is unknown or not the caller's", async () => {
        model.findOneAndUpdate.mockReturnValue(queryChain(null));

        await expect(
          service.updateBudgetEntry(OWNER_ID, entryId.toString(), { amountMinor: 1 }),
        ).rejects.toMatchObject({ status: 404, response: { message: 'Budget entry not found' } });
      });
    });

    describe('removeBudgetEntry', () => {
      it('returns 404 for a malformed entry id without writing', async () => {
        await expect(service.removeBudgetEntry(OWNER_ID, 'bad')).rejects.toMatchObject({ status: 404 });
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
      });

      it("pulls the entry from the caller's itinerary", async () => {
        model.findOneAndUpdate.mockReturnValue(queryChain(stored({ days: [storedDay('cairo')] })));

        const detail = await service.removeBudgetEntry(OWNER_ID, entryId.toString());

        expect(model.findOneAndUpdate).toHaveBeenCalledWith(
          { ownerUserId: OWNER_ID, 'days.budgetEntries._id': entryId },
          { $pull: { 'days.$.budgetEntries': { _id: entryId } } },
          { returnDocument: 'after' },
        );
        expect(detail.days[0].budgetEntries).toEqual([]);
      });

      it("returns 404 when the entry is unknown or not the caller's", async () => {
        model.findOneAndUpdate.mockReturnValue(queryChain(null));

        await expect(service.removeBudgetEntry(OWNER_ID, entryId.toString())).rejects.toMatchObject({
          status: 404,
          response: { message: 'Budget entry not found' },
        });
      });
    });
  });

  describe('searchFlights (ITN-26)', () => {
    const airport = (iataCode: string, cityId: string) => ({
      iataCode,
      name: `${iataCode} Airport`,
      city: { id: cityId, name: cityId },
      country: { code: 'XX', name: 'Country' },
      timeZone: 'UTC',
    });
    const page = { items: [], page: 1, limit: 10, total: 0 };
    const base = {
      tripType: ItineraryFlightTripType.ONE_WAY,
      originAirportId: 'LHR',
      adults: 2,
      children: 1,
      infants: 0,
      page: 1,
      limit: 10,
    };
    const withDays = (...cityIds: string[]) =>
      model.findOne.mockReturnValue(
        queryChain(
          stored({
            startDate: '2027-03-30',
            days: cityIds.map((cityId) => storedDay(cityId)),
          }),
        ),
      );

    beforeEach(() => {
      flightsService.searchFlights.mockResolvedValue(page);
      referenceDataService.findAllAirports.mockResolvedValue([airport('DXB', 'dubai')]);
    });

    it("searches one-way to the first day's city airport on the start date", async () => {
      withDays('dubai', 'dubai', 'cairo');

      const result = await service.searchFlights(OWNER_ID, ITINERARY_ID, base);

      expect(referenceDataService.findAllAirports).toHaveBeenCalledWith({ cityId: 'dubai' });
      expect(flightsService.searchFlights).toHaveBeenCalledWith({
        originAirportId: 'LHR',
        destinationAirportId: 'DXB',
        departureDate: '2027-03-30',
        adults: 2,
        children: 1,
        infants: 0,
        page: 1,
        limit: 10,
        sortBy: FlightSearchSortBy.DEPARTURE_TIME,
        sortOrder: SortOrder.ASC,
      });
      expect(result).toEqual({
        tripType: 'ONE_WAY',
        cityId: 'dubai',
        originAirportId: 'LHR',
        destinationAirportId: 'DXB',
        departureDate: '2027-03-30',
        returnDate: null,
        results: page,
      });
    });

    it("defaults a round trip's return to the last day's date, across a month boundary", async () => {
      withDays('dubai', 'dubai', 'cairo');
      const roundTrip = { outbound: page, return: page };
      flightsService.searchFlights.mockResolvedValue(roundTrip);

      const result = await service.searchFlights(OWNER_ID, ITINERARY_ID, {
        ...base,
        tripType: ItineraryFlightTripType.ROUND_TRIP,
        cabinClass: CabinClass.BUSINESS,
      });

      expect(flightsService.searchFlights).toHaveBeenCalledWith(
        expect.objectContaining({
          departureDate: '2027-03-30',
          returnDate: '2027-04-01',
          cabinClass: 'BUSINESS',
        }),
      );
      expect(result).toMatchObject({ tripType: 'ROUND_TRIP', returnDate: '2027-04-01', results: roundTrip });
    });

    it('projects just the owned itinerary search fields and skips linked bookings', async () => {
      const itinerary = stored({
        ownerUserId: new Types.ObjectId(OWNER_ID),
        startDate: '2027-03-30',
        days: [storedDay('dubai')],
        linkedBookings: [
          {
            _id: new Types.ObjectId(),
            bookingType: LinkedBookingType.FLIGHT,
            bookingId: new Types.ObjectId(),
            linkedAt: new Date(),
          },
        ],
      });
      const lookup = queryChain(itinerary);
      model.findOne.mockReturnValue(lookup);
      flightBookingsService.findForItinerary.mockResolvedValue([]);
      hotelBookingsService.findForItinerary.mockResolvedValue([]);

      await service.searchFlights(OWNER_ID, ITINERARY_ID, base);

      expect(model.findOne).toHaveBeenCalledTimes(1);
      expect(model.findOne).toHaveBeenCalledWith({ _id: ITINERARY_ID, ownerUserId: OWNER_ID });
      expect(lookup.select).toHaveBeenCalledWith({ _id: 0, startDate: 1, 'days.cityId': 1 });
      expect(lookup.lean).toHaveBeenCalledTimes(1);
      expect(flightBookingsService.findForItinerary).not.toHaveBeenCalled();
      expect(hotelBookingsService.findForItinerary).not.toHaveBeenCalled();
    });

    it('uses the dates the user sends, even outside the itinerary', async () => {
      withDays('dubai');

      await service.searchFlights(OWNER_ID, ITINERARY_ID, {
        ...base,
        tripType: ItineraryFlightTripType.ROUND_TRIP,
        departureDate: '2027-03-29',
        returnDate: '2027-04-05',
      });

      expect(flightsService.searchFlights).toHaveBeenCalledWith(
        expect.objectContaining({ departureDate: '2027-03-29', returnDate: '2027-04-05' }),
      );
    });

    it('rejects a return date on a one-way search without searching', async () => {
      withDays('dubai');

      await expect(
        service.searchFlights(OWNER_ID, ITINERARY_ID, { ...base, returnDate: '2027-04-05' }),
      ).rejects.toMatchObject({ status: 400, response: { details: { returnDate: expect.any(Array) } } });
      expect(flightsService.searchFlights).not.toHaveBeenCalled();
    });

    it('reports departureDate when departure is after the default return date', async () => {
      withDays('dubai', 'cairo');

      await expect(
        service.searchFlights(OWNER_ID, ITINERARY_ID, {
          ...base,
          tripType: ItineraryFlightTripType.ROUND_TRIP,
          departureDate: '2027-04-10',
        }),
      ).rejects.toMatchObject({
        status: 400,
        response: {
          details: {
            departureDate: [expect.stringMatching(/default return date \(2027-03-31\).*returnDate/)],
          },
        },
      });
      expect(flightsService.searchFlights).not.toHaveBeenCalled();
    });

    it('reports returnDate when the supplied return precedes departure', async () => {
      withDays('dubai');

      await expect(
        service.searchFlights(OWNER_ID, ITINERARY_ID, {
          ...base,
          tripType: ItineraryFlightTripType.ROUND_TRIP,
          departureDate: '2027-04-10',
          returnDate: '2027-04-09',
        }),
      ).rejects.toMatchObject({
        status: 400,
        response: { details: { returnDate: ['returnDate must be on or after departureDate'] } },
      });
      expect(flightsService.searchFlights).not.toHaveBeenCalled();
    });

    it('rejects an itinerary with no days without searching', async () => {
      withDays();

      await expect(service.searchFlights(OWNER_ID, ITINERARY_ID, base)).rejects.toMatchObject({
        status: 400,
        response: {
          details: { days: ["Add a day first: the destination comes from the first day's city."] },
        },
      });
      expect(flightsService.searchFlights).not.toHaveBeenCalled();
    });

    it("accepts a chosen airport of the city and rejects one outside it", async () => {
      withDays('dubai');
      referenceDataService.findAllAirports.mockResolvedValue([airport('DXB', 'dubai'), airport('DWC', 'dubai')]);

      await service.searchFlights(OWNER_ID, ITINERARY_ID, { ...base, destinationAirportId: 'DWC' });
      expect(flightsService.searchFlights).toHaveBeenCalledWith(
        expect.objectContaining({ destinationAirportId: 'DWC' }),
      );

      await expect(
        service.searchFlights(OWNER_ID, ITINERARY_ID, { ...base, destinationAirportId: 'CAI' }),
      ).rejects.toMatchObject({
        status: 400,
        response: { details: { destinationAirportId: ['CAI is not an airport of dubai; choose one of DXB, DWC'] } },
      });
    });

    it('reports originAirportId when the automatic destination matches the origin', async () => {
      withDays('dubai');

      await expect(
        service.searchFlights(OWNER_ID, ITINERARY_ID, { ...base, originAirportId: 'DXB' }),
      ).rejects.toMatchObject({
        status: 400,
        response: { details: { originAirportId: [expect.stringMatching(/DXB.*dubai.*origin/)] } },
      });
      expect(flightsService.searchFlights).not.toHaveBeenCalled();
    });

    it('asks the user to choose when the city has several airports', async () => {
      withDays('dubai');
      referenceDataService.findAllAirports.mockResolvedValue([airport('DXB', 'dubai'), airport('DWC', 'dubai')]);

      await expect(service.searchFlights(OWNER_ID, ITINERARY_ID, base)).rejects.toMatchObject({
        status: 400,
        response: { details: { destinationAirportId: ['dubai has several airports; choose one of DXB, DWC'] } },
      });
      expect(flightsService.searchFlights).not.toHaveBeenCalled();
    });

    it('rejects a city with no airport', async () => {
      withDays('petra');
      referenceDataService.findAllAirports.mockResolvedValue([]);

      await expect(service.searchFlights(OWNER_ID, ITINERARY_ID, base)).rejects.toMatchObject({
        status: 400,
        response: { details: { destinationAirportId: ['petra has no airport in the airport list'] } },
      });
    });

    it("returns 404 for an unknown or someone else's itinerary without searching", async () => {
      model.findOne.mockReturnValue(queryChain(null));

      await expect(service.searchFlights(OWNER_ID, ITINERARY_ID, base)).rejects.toMatchObject({ status: 404 });
      expect(flightsService.searchFlights).not.toHaveBeenCalled();
    });
  });
});
