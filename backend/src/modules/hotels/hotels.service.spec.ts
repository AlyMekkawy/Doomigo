import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { HotelsService } from './hotels.service';
import { Hotel } from './schemas/hotel.schema';

describe('HotelsService', () => {
  let service: HotelsService;
  const model = { find: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HotelsService,
        { provide: getModelToken(Hotel.name), useValue: model },
      ],
    }).compile();

    service = module.get(HotelsService);
  });

  describe('findNamesByIds (ACC-17)', () => {
    it('looks up each valid id once and maps id to name', async () => {
      const id = new Types.ObjectId();
      const query = {
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([{ _id: id, name: 'Nile Palace' }]),
      };
      model.find.mockReturnValue(query);

      const names = await service.findNamesByIds([id.toString(), id.toString(), 'bad']);

      expect(model.find).toHaveBeenCalledWith({ _id: { $in: [id.toString()] } });
      expect(names).toEqual(new Map([[id.toString(), 'Nile Palace']]));
    });

    it('skips the query when there is no valid id', async () => {
      await expect(service.findNamesByIds(['bad'])).resolves.toEqual(new Map());
      expect(model.find).not.toHaveBeenCalled();
    });
  });
});
