import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { StorageService } from '../../common/media/storage.service';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { AccountStatus } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { Visibility } from './itineraries.enums';
import {
  PublicItinerariesService,
  escapeRegex,
} from './public-itineraries.service';
import { Itinerary } from './schemas/itinerary.schema';

const AUTHOR_ID = new Types.ObjectId();
const DEACTIVATED_ID = new Types.ObjectId();
const ITINERARY_ID = new Types.ObjectId();
const PUBLISHED_AT = new Date('2026-11-01T00:00:00.000Z');

describe('PublicItinerariesService', () => {
  let service: PublicItinerariesService;
  const model = {
    aggregate: jest.fn(),
    countDocuments: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
  };
  const storageService = { copy: jest.fn(), delete: jest.fn() };
  const referenceDataService = {
    findCountryIdsByName: jest.fn(),
    findCityIdsByName: jest.fn(),
  };
  const usersService = {
    findDeactivatedUserIds: jest.fn(),
    findPublicAuthorsByIds: jest.fn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PublicItinerariesService,
        { provide: getModelToken(Itinerary.name), useValue: model },
        { provide: UsersService, useValue: usersService },
        { provide: StorageService, useValue: storageService },
        { provide: ReferenceDataService, useValue: referenceDataService },
      ],
    }).compile();

    service = module.get(PublicItinerariesService);
  });

  describe('search (ITN-20)', () => {
    beforeEach(() => {
      usersService.findDeactivatedUserIds.mockResolvedValue([DEACTIVATED_ID]);
      model.aggregate.mockReturnValue({
        exec: jest.fn().mockResolvedValue([
          {
            _id: ITINERARY_ID,
            ownerUserId: AUTHOR_ID,
            title: 'Cairo trip',
            countryIds: ['EG'],
            startDate: '2026-12-01',
            dayCount: 3,
            publishedAt: PUBLISHED_AT,
          },
        ]),
      });
      model.countDocuments.mockReturnValue({
        exec: jest.fn().mockResolvedValue(11),
      });
      usersService.findPublicAuthorsByIds.mockResolvedValue(
        new Map([
          [
            AUTHOR_ID.toString(),
            { name: 'Mona', status: AccountStatus.ACTIVE },
          ],
        ]),
      );
    });

    it('matches PUBLIC itineraries of non-deactivated owners, newest published first, and pages', async () => {
      await service.search({ page: 2, limit: 10 });

      const filter = {
        visibility: Visibility.PUBLIC,
        'moderation.isHidden': { $ne: true },
        ownerUserId: { $nin: [DEACTIVATED_ID] },
      };
      const pipeline = model.aggregate.mock.calls[0][0];
      expect(pipeline[0]).toEqual({ $match: filter });
      expect(pipeline[1]).toEqual({ $sort: { publishedAt: -1, _id: -1 } });
      expect(pipeline[2]).toEqual({ $skip: 10 });
      expect(pipeline[3]).toEqual({ $limit: 10 });
      expect(model.countDocuments).toHaveBeenCalledWith(filter);
    });

    it('projects only the public summary fields (no days, budgets or transport costs)', async () => {
      await service.search({ page: 1, limit: 10 });

      const project = model.aggregate.mock.calls[0][0][4].$project;
      expect(Object.keys(project).sort()).toEqual(
        [
          'countryIds',
          'dayCount',
          'ownerUserId',
          'publishedAt',
          'startDate',
          'title',
        ].sort(),
      );
    });

    it('returns each item with the author id and name only', async () => {
      const result = await service.search({ page: 1, limit: 10 });

      expect(usersService.findPublicAuthorsByIds).toHaveBeenCalledWith([
        AUTHOR_ID.toString(),
      ]);
      expect(result).toEqual({
        items: [
          {
            id: ITINERARY_ID.toString(),
            title: 'Cairo trip',
            countryIds: ['EG'],
            startDate: '2026-12-01',
            dayCount: 3,
            publishedAt: PUBLISHED_AT,
            author: { id: AUTHOR_ID.toString(), name: 'Mona' },
          },
        ],
        page: 1,
        limit: 10,
        total: 11,
      });
    });

    it('falls back to "Deleted user" when the author record is missing', async () => {
      usersService.findPublicAuthorsByIds.mockResolvedValue(new Map());

      const result = await service.search({ page: 1, limit: 10 });

      expect(result.items[0].author).toEqual({
        id: AUTHOR_ID.toString(),
        name: 'Deleted user',
      });
    });
  });
  describe('search filters (ITN-21)', () => {
    beforeEach(() => {
      usersService.findDeactivatedUserIds.mockResolvedValue([]);
      model.aggregate.mockReturnValue({
        exec: jest.fn().mockResolvedValue([]),
      });
      model.countDocuments.mockReturnValue({
        exec: jest.fn().mockResolvedValue(0),
      });
      usersService.findPublicAuthorsByIds.mockResolvedValue(new Map());
      referenceDataService.findCountryIdsByName.mockResolvedValue(['EG']);
      referenceDataService.findCityIdsByName.mockResolvedValue(['cairo']);
    });

    it('adds every filter to the match used for the page and the total', async () => {
      await service.search({
        page: 1,
        limit: 10,
        q: 'Nile (a+)+$',
        minDays: 3,
        maxDays: 5,
        countryId: 'EG',
        cityId: 'cairo',
      });

      const filter = {
        visibility: Visibility.PUBLIC,
        'moderation.isHidden': { $ne: true },
        ownerUserId: { $nin: [] },
        $or: [
          { title: { $regex: 'Nile \\(a\\+\\)\\+\\$', $options: 'i' } },
          { countryIds: { $in: ['EG'] } },
          { 'days.cityId': { $in: ['cairo'] } },
        ],
        'days.2': { $exists: true },
        'days.5': { $exists: false },
        countryIds: 'EG',
        'days.cityId': 'cairo',
      };
      expect(model.aggregate.mock.calls[0][0][0]).toEqual({ $match: filter });
      expect(model.countDocuments).toHaveBeenCalledWith(filter);
      // The raw keyword goes to the name lookups, which escape it themselves.
      expect(referenceDataService.findCountryIdsByName).toHaveBeenCalledWith(
        'Nile (a+)+$',
      );
      expect(referenceDataService.findCityIdsByName).toHaveBeenCalledWith(
        'Nile (a+)+$',
      );
    });

    it('matches only the title when no country or city name matches', async () => {
      referenceDataService.findCountryIdsByName.mockResolvedValue([]);
      referenceDataService.findCityIdsByName.mockResolvedValue([]);

      await service.search({ page: 1, limit: 10, q: 'zzz' });

      expect(model.countDocuments).toHaveBeenCalledWith({
        visibility: Visibility.PUBLIC,
        'moderation.isHidden': { $ne: true },
        ownerUserId: { $nin: [] },
        $or: [
          { title: { $regex: 'zzz', $options: 'i' } },
          { countryIds: { $in: [] } },
          { 'days.cityId': { $in: [] } },
        ],
      });
    });

    it('leaves out filters that are not sent', async () => {
      await service.search({ page: 1, limit: 10 });

      expect(referenceDataService.findCountryIdsByName).not.toHaveBeenCalled();
      expect(referenceDataService.findCityIdsByName).not.toHaveBeenCalled();

      expect(model.countDocuments).toHaveBeenCalledWith({
        visibility: Visibility.PUBLIC,
        'moderation.isHidden': { $ne: true },
        ownerUserId: { $nin: [] },
      });
    });
  });

  describe('escapeRegex (ITN-21)', () => {
    it.each(['(a+)+$', '.*', 'a|b', '[x]{2}\\d', '^?'])(
      'makes %j match only itself',
      (input) => {
        const pattern = new RegExp(escapeRegex(input), 'i');
        expect(pattern.test(input)).toBe(true);
        expect(pattern.test('anything else')).toBe(false);
      },
    );
  });

  describe('getPublic and clone (ITN-21)', () => {
    const CALLER_ID = new Types.ObjectId().toString();
    const day = {
      _id: new Types.ObjectId(),
      cityId: 'cairo',
      notes: 'Museum day',
      activities: [
        {
          _id: new Types.ObjectId(),
          title: 'Egyptian Museum',
          description: 'Morning visit',
          attractionId: null,
          startTime: '09:00',
          images: [
            {
              _id: new Types.ObjectId(),
              url: '/uploads/123e4567-e89b-42d3-a456-426614174000.png',
              storageKey: '123e4567-e89b-42d3-a456-426614174000.png',
              mimeType: 'image/png',
              sizeBytes: 1234,
              uploadedAt: new Date('2026-10-01T00:00:00.000Z'),
            },
          ],
        },
      ],
      budgetEntries: [
        {
          _id: new Types.ObjectId(),
          category: 'FOOD',
          description: 'Lunch',
          amountMinor: 50000,
          currency: 'EGP',
        },
      ],
    };
    const source = (overrides: Record<string, unknown> = {}) => ({
      _id: ITINERARY_ID,
      ownerUserId: AUTHOR_ID,
      title: 'Cairo trip',
      description: 'Five days',
      countryIds: ['EG'],
      startDate: '2026-12-01',
      visibility: Visibility.PUBLIC,
      publishedAt: PUBLISHED_AT,
      displayCurrency: 'EGP',
      days: [day],
      transportCosts: [],
      clonedFrom: null,
      createdAt: PUBLISHED_AT,
      updatedAt: PUBLISHED_AT,
      ...overrides,
    });
    const findOneReturns = (result: unknown) =>
      model.findOne.mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(result),
      });
    const authorIs = (status: AccountStatus) =>
      usersService.findPublicAuthorsByIds.mockResolvedValue(
        new Map([[AUTHOR_ID.toString(), { name: 'Mona', status }]]),
      );

    it('returns the public view with the author and without the owner id', async () => {
      findOneReturns(source());
      authorIs(AccountStatus.ACTIVE);

      const result = await service.getPublic(ITINERARY_ID.toString());

      expect(model.findOne).toHaveBeenCalledWith({
        _id: ITINERARY_ID.toString(),
        visibility: Visibility.PUBLIC,
        'moderation.isHidden': { $ne: true },
      });
      expect(result.author).toEqual({ id: AUTHOR_ID.toString(), name: 'Mona' });
      expect(result.days[0]).toMatchObject({
        dayNumber: 1,
        date: '2026-12-01',
        activities: [{ title: 'Egyptian Museum' }],
        budgetEntries: [{ amountMinor: 50000 }],
      });
      expect(result).not.toHaveProperty('ownerUserId');
      expect(JSON.stringify(result)).not.toContain('storageKey');
    });

    it('returns 404 for a malformed id without querying', async () => {
      await expect(service.getPublic('bad')).rejects.toMatchObject({
        status: 404,
        response: { code: 'NOT_FOUND' },
      });
      expect(model.findOne).not.toHaveBeenCalled();
    });

    it('returns 404 when the itinerary is not public or unknown', async () => {
      findOneReturns(null);

      await expect(
        service.getPublic(ITINERARY_ID.toString()),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('returns 404 when the author is deactivated', async () => {
      findOneReturns(source());
      authorIs(AccountStatus.DEACTIVATED);

      await expect(
        service.getPublic(ITINERARY_ID.toString()),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        service.clone(CALLER_ID, ITINERARY_ID.toString()),
      ).rejects.toMatchObject({ status: 404 });
      expect(model.create).not.toHaveBeenCalled();
    });

    it('refuses to clone your own itinerary with 403', async () => {
      findOneReturns(source());
      authorIs(AccountStatus.ACTIVE);

      await expect(
        service.clone(AUTHOR_ID.toString(), ITINERARY_ID.toString()),
      ).rejects.toMatchObject({
        status: 403,
        response: {
          code: 'FORBIDDEN',
          message: 'You cannot clone your own itinerary',
        },
      });
      expect(model.create).not.toHaveBeenCalled();
    });

    it('creates a private deep copy with new ids, copied images and a clonedFrom snapshot', async () => {
      findOneReturns(source());
      authorIs(AccountStatus.ACTIVE);
      storageService.copy.mockResolvedValue({
        url: '/uploads/223e4567-e89b-42d3-a456-426614174000.png',
        storageKey: '223e4567-e89b-42d3-a456-426614174000.png',
      });
      model.create.mockImplementation(async (doc: Record<string, unknown>) => ({
        toObject: () => ({
          _id: new Types.ObjectId(),
          ...doc,
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      }));

      const result = await service.clone(CALLER_ID, ITINERARY_ID.toString());

      expect(storageService.copy).toHaveBeenCalledWith(
        '123e4567-e89b-42d3-a456-426614174000.png',
      );
      const created = model.create.mock.calls[0][0];
      expect(created).toMatchObject({
        ownerUserId: new Types.ObjectId(CALLER_ID),
        title: 'Cairo trip',
        description: 'Five days',
        visibility: Visibility.PRIVATE,
        publishedAt: null,
        displayCurrency: 'EGP',
        clonedFrom: {
          itineraryId: ITINERARY_ID,
          authorUserId: AUTHOR_ID,
          authorName: 'Mona',
          title: 'Cairo trip',
          clonedAt: expect.any(Date),
        },
      });
      const copiedDay = created.days[0];
      const copiedActivity = copiedDay.activities[0];
      expect(copiedDay._id).not.toEqual(day._id);
      expect(copiedActivity._id).not.toEqual(day.activities[0]._id);
      expect(copiedActivity.images[0]._id).not.toEqual(
        day.activities[0].images[0]._id,
      );
      expect(copiedActivity.images[0].storageKey).toBe(
        '223e4567-e89b-42d3-a456-426614174000.png',
      );
      expect(copiedDay.budgetEntries[0]._id).not.toEqual(
        day.budgetEntries[0]._id,
      );
      expect(copiedDay.budgetEntries[0]).toMatchObject({
        category: 'FOOD',
        amountMinor: 50000,
      });
      expect(result.visibility).toBe(Visibility.PRIVATE);
      expect(result.clonedFrom?.authorName).toBe('Mona');
    });

    it('deletes the copied files when the clone cannot be saved', async () => {
      findOneReturns(source());
      authorIs(AccountStatus.ACTIVE);
      storageService.copy.mockResolvedValue({
        url: '/uploads/223e4567-e89b-42d3-a456-426614174000.png',
        storageKey: '223e4567-e89b-42d3-a456-426614174000.png',
      });
      storageService.delete.mockResolvedValue(undefined);
      model.create.mockRejectedValue(new Error('validation failed'));

      await expect(
        service.clone(CALLER_ID, ITINERARY_ID.toString()),
      ).rejects.toThrow('validation failed');
      expect(storageService.delete).toHaveBeenCalledWith(
        '223e4567-e89b-42d3-a456-426614174000.png',
      );
    });
  });
});
