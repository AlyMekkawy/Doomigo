import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';

import { ReferenceDataService } from './reference-data.service';
import { City } from './schemas/city.schema';

describe('ReferenceDataService', () => {
  let service: ReferenceDataService;
  const exec = jest.fn();
  const model = { findById: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    model.findById.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec,
    });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReferenceDataService,
        { provide: getModelToken(City.name), useValue: model },
      ],
    }).compile();

    service = module.get(ReferenceDataService);
  });

  it('maps a city to its reference fields', async () => {
    exec.mockResolvedValue({ _id: 'cairo', countryCode: 'EG', timeZone: 'Africa/Cairo' });

    await expect(service.findCityById('cairo')).resolves.toEqual({
      id: 'cairo',
      countryCode: 'EG',
      timeZone: 'Africa/Cairo',
    });
    expect(model.findById).toHaveBeenCalledWith('cairo');
  });

  it('reports a missing time zone as null', async () => {
    exec.mockResolvedValue({ _id: 'cairo', countryCode: 'EG' });

    const city = await service.findCityById('cairo');

    expect(city?.timeZone).toBeNull();
  });

  it('returns null for an unknown city', async () => {
    exec.mockResolvedValue(null);

    await expect(service.findCityById('atlantis')).resolves.toBeNull();
  });
});
