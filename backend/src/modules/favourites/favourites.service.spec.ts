import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { HotelsService } from '../hotels/hotels.service';
import { PublicItinerariesService } from '../itineraries/public-itineraries.service';
import { FavouriteTargetType } from './favourites.enums';
import { FavouritesService } from './favourites.service';
import { Favourite } from './schemas/favourite.schema';

const USER = new Types.ObjectId().toString();
const TARGET = new Types.ObjectId().toString();
const CREATED = new Date('2026-11-01T00:00:00.000Z');

const chain = (result: unknown) => ({
  sort: jest.fn().mockReturnThis(),
  skip: jest.fn().mockReturnThis(),
  limit: jest.fn().mockReturnThis(),
  lean: jest.fn().mockReturnThis(),
  exec: jest.fn().mockResolvedValue(result),
});

describe('FavouritesService', () => {
  let service: FavouritesService;
  const model = {
    findOne: jest.fn(),
    find: jest.fn(),
    create: jest.fn(),
    deleteOne: jest.fn(),
    countDocuments: jest.fn(),
  };
  const hotelsService = { findActiveSummariesByIds: jest.fn() };
  const itinerariesService = { findPublicSummariesByIds: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FavouritesService,
        { provide: getModelToken(Favourite.name), useValue: model },
        { provide: HotelsService, useValue: hotelsService },
        { provide: PublicItinerariesService, useValue: itinerariesService },
      ],
    }).compile();
    service = module.get(FavouritesService);
  });

  describe('add', () => {
    it('404s without writing when the target is not available', async () => {
      hotelsService.findActiveSummariesByIds.mockResolvedValue(new Map());

      await expect(
        service.add(USER, FavouriteTargetType.HOTEL, TARGET),
      ).rejects.toMatchObject({ status: 404 });
      expect(model.create).not.toHaveBeenCalled();
    });

    it('returns the existing favourite without writing again', async () => {
      itinerariesService.findPublicSummariesByIds.mockResolvedValue(
        new Map([[TARGET, {}]]),
      );
      model.findOne.mockReturnValue(chain({ createdAt: CREATED }));

      await expect(
        service.add(USER, FavouriteTargetType.ITINERARY, TARGET),
      ).resolves.toEqual({
        targetType: 'ITINERARY',
        targetId: TARGET,
        addedAt: CREATED,
      });
      expect(model.create).not.toHaveBeenCalled();
    });

    it('treats a duplicate key from a parallel request as saved', async () => {
      hotelsService.findActiveSummariesByIds.mockResolvedValue(
        new Map([[TARGET, {}]]),
      );
      model.findOne
        .mockReturnValueOnce(chain(null))
        .mockReturnValueOnce(chain({ createdAt: CREATED }));
      model.create.mockRejectedValue(
        Object.assign(new Error('E11000 duplicate key'), { code: 11000 }),
      );

      await expect(
        service.add(USER, FavouriteTargetType.HOTEL, TARGET),
      ).resolves.toMatchObject({ targetId: TARGET, addedAt: CREATED });
    });

    it('rethrows other write errors', async () => {
      hotelsService.findActiveSummariesByIds.mockResolvedValue(
        new Map([[TARGET, {}]]),
      );
      model.findOne.mockReturnValue(chain(null));
      model.create.mockRejectedValue(new Error('boom'));

      await expect(
        service.add(USER, FavouriteTargetType.HOTEL, TARGET),
      ).rejects.toThrow('boom');
    });
  });

  describe('remove', () => {
    it('does not query for a malformed id', async () => {
      await service.remove(USER, FavouriteTargetType.HOTEL, 'bad');
      expect(model.deleteOne).not.toHaveBeenCalled();
    });

    it("deletes only the caller's entry", async () => {
      model.deleteOne.mockReturnValue({ exec: jest.fn().mockResolvedValue({}) });

      await service.remove(USER, FavouriteTargetType.HOTEL, TARGET);

      expect(model.deleteOne).toHaveBeenCalledWith({
        userId: new Types.ObjectId(USER),
        targetType: 'HOTEL',
        targetId: new Types.ObjectId(TARGET),
      });
    });
  });

  describe('list', () => {
    it('shows item null for a target that is no longer available and skips empty lookups', async () => {
      model.find.mockReturnValue(
        chain([
          {
            targetType: 'HOTEL',
            targetId: new Types.ObjectId(TARGET),
            createdAt: CREATED,
          },
        ]),
      );
      model.countDocuments.mockReturnValue({
        exec: jest.fn().mockResolvedValue(1),
      });
      hotelsService.findActiveSummariesByIds.mockResolvedValue(new Map());

      const res = await service.list(USER, { page: 1, limit: 10 });

      expect(res).toEqual({
        items: [
          { targetType: 'HOTEL', targetId: TARGET, addedAt: CREATED, item: null },
        ],
        page: 1,
        limit: 10,
        total: 1,
      });
      expect(itinerariesService.findPublicSummariesByIds).not.toHaveBeenCalled();
    });
  });
});
