import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { ImageMimeType } from '../../common/schemas/image.schema';
import { StorageService } from '../../common/storage/storage.service';
import { MAX_IMAGES_PER_ENTITY } from '../../config/business.constants';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { CreateHotelDto } from './dto/create-hotel.dto';
import { HotelsService } from './hotels.service';
import { Hotel } from './schemas/hotel.schema';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

describe('HotelsService', () => {
  let service: HotelsService;
  const model = { find: jest.fn(), create: jest.fn() };
  const referenceDataService = { findCityById: jest.fn() };
  const storageService = { save: jest.fn(), delete: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HotelsService,
        { provide: getModelToken(Hotel.name), useValue: model },
        { provide: ReferenceDataService, useValue: referenceDataService },
        { provide: StorageService, useValue: storageService },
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

  describe('create (HTL-01)', () => {
    const dto: CreateHotelDto = {
      name: 'Nile Palace',
      address: '1 Corniche El Nil',
      cityId: 'cairo',
      checkInTime: '14:00',
      checkOutTime: '12:00',
    };
    const cairo = { id: 'cairo', countryCode: 'EG', timeZone: 'Africa/Cairo' };

    const persisted = (fields: Record<string, unknown>) => ({
      _id: new Types.ObjectId(),
      ...fields,
      images: ((fields.images ?? []) as Record<string, unknown>[]).map((image) => ({
        _id: new Types.ObjectId(),
        ...image,
      })),
    });

    const failureDetails = async (promise: Promise<unknown>) => {
      const error = (await promise.catch((caught: unknown) => caught)) as {
        getResponse: () => { code: string; details: Record<string, string[]> };
      };
      return error.getResponse();
    };

    beforeEach(() => {
      referenceDataService.findCityById.mockResolvedValue(cairo);
      model.create.mockImplementation((fields: Record<string, unknown>) =>
        Promise.resolve(persisted(fields)),
      );
      storageService.save.mockResolvedValue({ url: '/api/uploads/k.png', storageKey: 'k.png' });
      storageService.delete.mockResolvedValue(undefined);
    });

    it('stores sniffed photos and persists them with the city time zone', async () => {
      const result = await service.create(dto, [{ buffer: PNG }]);

      expect(storageService.save).toHaveBeenCalledWith(PNG, ImageMimeType.PNG);
      expect(model.create).toHaveBeenCalledWith(
        expect.objectContaining({
          cityId: 'cairo',
          timeZone: 'Africa/Cairo',
          amenities: [],
          images: [
            expect.objectContaining({
              url: '/api/uploads/k.png',
              storageKey: 'k.png',
              mimeType: ImageMimeType.PNG,
              sizeBytes: PNG.length,
            }),
          ],
        }),
      );
      expect(result.countryCode).toBe('EG');
      expect(result.images[0]).not.toHaveProperty('storageKey');
    });

    it('prefers a supplied time zone over the city time zone', async () => {
      await service.create(Object.assign({}, dto, { timeZone: 'Europe/Paris' }), []);

      expect(model.create).toHaveBeenCalledWith(
        expect.objectContaining({ timeZone: 'Europe/Paris' }),
      );
    });

    it('rejects an unknown city before storing anything', async () => {
      referenceDataService.findCityById.mockResolvedValue(null);

      const response = await failureDetails(service.create(dto, [{ buffer: PNG }]));

      expect(response.code).toBe('VALIDATION_FAILED');
      expect(response.details.cityId).toHaveLength(1);
      expect(storageService.save).not.toHaveBeenCalled();
    });

    it('rejects when neither the request nor the city has a time zone', async () => {
      referenceDataService.findCityById.mockResolvedValue({ ...cairo, timeZone: null });

      const response = await failureDetails(service.create(dto, []));

      expect(response.details.timeZone).toHaveLength(1);
      expect(model.create).not.toHaveBeenCalled();
    });

    it('stores nothing when any photo fails sniffing', async () => {
      const photos = [{ buffer: PNG }, { buffer: Buffer.from('not an image') }];

      const response = await failureDetails(service.create(dto, photos));

      expect(response.details.photos).toHaveLength(1);
      expect(storageService.save).not.toHaveBeenCalled();
      expect(model.create).not.toHaveBeenCalled();
    });

    it('rejects more photos than the limit', async () => {
      const photos = Array.from({ length: MAX_IMAGES_PER_ENTITY + 1 }, () => ({ buffer: PNG }));

      const response = await failureDetails(service.create(dto, photos));

      expect(response.details.photos).toHaveLength(1);
      expect(storageService.save).not.toHaveBeenCalled();
    });

    it('deletes stored photos when the hotel cannot be saved', async () => {
      const failure = new Error('insert failed');
      model.create.mockRejectedValue(failure);

      await expect(service.create(dto, [{ buffer: PNG }])).rejects.toBe(failure);

      expect(storageService.delete).toHaveBeenCalledWith('k.png');
    });

    it('deletes earlier photos when a later one cannot be stored', async () => {
      const failure = new Error('disk full');
      storageService.save
        .mockResolvedValueOnce({ url: '/api/uploads/k.png', storageKey: 'k.png' })
        .mockRejectedValueOnce(failure);

      await expect(
        service.create(dto, [{ buffer: PNG }, { buffer: PNG }]),
      ).rejects.toBe(failure);

      expect(storageService.delete).toHaveBeenCalledTimes(1);
      expect(storageService.delete).toHaveBeenCalledWith('k.png');
      expect(model.create).not.toHaveBeenCalled();
    });

    it('still reports the original failure when cleanup fails', async () => {
      const failure = new Error('insert failed');
      model.create.mockRejectedValue(failure);
      storageService.delete.mockRejectedValue(new Error('cleanup failed'));

      await expect(service.create(dto, [{ buffer: PNG }])).rejects.toBe(failure);
    });
  });
});
