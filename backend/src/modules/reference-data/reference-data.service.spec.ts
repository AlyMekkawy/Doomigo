import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';

import { ReferenceDataService } from './reference-data.service';
import { City } from './schemas/city.schema';
import { Country } from './schemas/country.schema';

describe('ReferenceDataService', () => {
  let service: ReferenceDataService;
  const exec = jest.fn();
  const model = { findById: jest.fn() };
  const countryExec = jest.fn();
  const countryModel = { find: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    model.findById.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec,
    });
    countryModel.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: countryExec,
    });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReferenceDataService,
        { provide: getModelToken(City.name), useValue: model },
        { provide: getModelToken(Country.name), useValue: countryModel },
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

  describe('findExistingCountryIds (ITN-01)', () => {
    it('looks up each code once and returns the ones that exist', async () => {
      countryExec.mockResolvedValue([{ _id: 'EG' }, { _id: 'AE' }]);

      const found = await service.findExistingCountryIds(['EG', 'EG', 'AE', 'ZZ']);

      expect(countryModel.find).toHaveBeenCalledWith({ _id: { $in: ['EG', 'AE', 'ZZ'] } });
      expect(found).toEqual(new Set(['EG', 'AE']));
    });

    it('skips the query for an empty list', async () => {
      await expect(service.findExistingCountryIds([])).resolves.toEqual(new Set());
      expect(countryModel.find).not.toHaveBeenCalled();
    });
  });
});
