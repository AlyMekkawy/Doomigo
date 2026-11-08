import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { ItinerariesService } from './itineraries.service';
import { Itinerary } from './schemas/itinerary.schema';

describe('ItinerariesService', () => {
  let service: ItinerariesService;
  const model = { exists: jest.fn(), findOne: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ItinerariesService,
        { provide: getModelToken(Itinerary.name), useValue: model },
      ],
    }).compile();

    service = module.get<ItinerariesService>(ItinerariesService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('isAttachableBy', () => {
    const itineraryId = new Types.ObjectId().toString();
    const userId = new Types.ObjectId().toString();

    it('matches public itineraries or ones owned by the user', async () => {
      model.exists.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ _id: itineraryId }),
      });

      await expect(service.isAttachableBy(itineraryId, userId)).resolves.toBe(true);
      expect(model.exists).toHaveBeenCalledWith({
        _id: itineraryId,
        $or: [{ visibility: 'PUBLIC' }, { ownerUserId: userId }],
      });
    });

    it('is false when nothing matches', async () => {
      model.exists.mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      });

      await expect(service.isAttachableBy(itineraryId, userId)).resolves.toBe(false);
    });
  });

  describe('findPublicSummary', () => {
    const itineraryId = new Types.ObjectId();
    const chain = (result: unknown) => ({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(result),
    });

    it('returns id and title for a public itinerary', async () => {
      model.findOne.mockReturnValue(chain({ _id: itineraryId, title: 'Trip' }));

      await expect(service.findPublicSummary(itineraryId.toString())).resolves.toEqual({
        id: itineraryId.toString(),
        title: 'Trip',
      });
      expect(model.findOne).toHaveBeenCalledWith({
        _id: itineraryId.toString(),
        visibility: 'PUBLIC',
      });
    });

    it('returns null when it is private or missing', async () => {
      model.findOne.mockReturnValue(chain(null));

      await expect(
        service.findPublicSummary(itineraryId.toString()),
      ).resolves.toBeNull();
    });
  });
});
