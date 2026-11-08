import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { AccountStatus } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { Visibility } from './itineraries.enums';
import { PublicItinerariesService } from './public-itineraries.service';
import { Itinerary } from './schemas/itinerary.schema';

const AUTHOR_ID = new Types.ObjectId();
const DEACTIVATED_ID = new Types.ObjectId();
const ITINERARY_ID = new Types.ObjectId();
const PUBLISHED_AT = new Date('2026-11-01T00:00:00.000Z');

describe('PublicItinerariesService', () => {
  let service: PublicItinerariesService;
  const model = { aggregate: jest.fn(), countDocuments: jest.fn() };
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
});
