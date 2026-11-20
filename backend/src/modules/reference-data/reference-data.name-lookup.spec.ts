import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';

import { ReferenceDataService } from './reference-data.service';
import { Airport } from './schemas/airport.schema';
import { City } from './schemas/city.schema';
import { Country } from './schemas/country.schema';

// ITN-21: name lookups used by the public itinerary keyword search and the PDF export (ITN-28). Kept apart from
// reference-data.service.spec.ts.
type Chain = { select: jest.Mock; lean: jest.Mock; exec: jest.Mock };

const chainOf = (result: unknown): Chain => {
  const chain = {} as Chain;
  chain.select = jest.fn(() => chain);
  chain.lean = jest.fn(() => chain);
  chain.exec = jest.fn().mockResolvedValue(result);
  return chain;
};

describe('ReferenceDataService name lookups (ITN-21)', () => {
  let service: ReferenceDataService;
  const cityModel = { find: jest.fn() };
  const countryModel = { find: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReferenceDataService,
        { provide: getModelToken(City.name), useValue: cityModel },
        { provide: getModelToken(Country.name), useValue: countryModel },
        { provide: getModelToken(Airport.name), useValue: {} },
      ],
    }).compile();

    service = module.get(ReferenceDataService);
  });

  describe('findCountryIdsByName', () => {
    it('returns the codes of countries whose name contains the keyword, case-insensitive', async () => {
      const chain = chainOf([{ _id: 'EG' }]);
      countryModel.find.mockReturnValue(chain);

      await expect(service.findCountryIdsByName('egy')).resolves.toEqual([
        'EG',
      ]);
      expect(countryModel.find).toHaveBeenCalledWith({
        name: { $regex: 'egy', $options: 'i' },
      });
      expect(chain.select).toHaveBeenCalledWith({ _id: 1 });
    });

    it('escapes regex characters so they match literally', async () => {
      countryModel.find.mockReturnValue(chainOf([]));

      await service.findCountryIdsByName('(a+)+$');

      expect(countryModel.find).toHaveBeenCalledWith({
        name: { $regex: '\\(a\\+\\)\\+\\$', $options: 'i' },
      });
    });

    it('returns an empty list when nothing matches', async () => {
      countryModel.find.mockReturnValue(chainOf([]));

      await expect(service.findCountryIdsByName('atlantis')).resolves.toEqual(
        [],
      );
    });
  });

  describe('findCityIdsByName', () => {
    it('returns the ids of cities whose name contains the keyword, case-insensitive', async () => {
      const chain = chainOf([{ _id: 'cairo' }]);
      cityModel.find.mockReturnValue(chain);

      await expect(service.findCityIdsByName('CAI')).resolves.toEqual([
        'cairo',
      ]);
      expect(cityModel.find).toHaveBeenCalledWith({
        name: { $regex: 'CAI', $options: 'i' },
      });
      expect(chain.select).toHaveBeenCalledWith({ _id: 1 });
    });

    it('escapes regex characters so they match literally', async () => {
      cityModel.find.mockReturnValue(chainOf([]));

      await service.findCityIdsByName('.*');

      expect(cityModel.find).toHaveBeenCalledWith({
        name: { $regex: '\\.\\*', $options: 'i' },
      });
    });
  });

  describe('findCityNamesByIds (ITN-28)', () => {
    it('returns each known city name in one query, de-duplicating the ids', async () => {
      const chain = chainOf([{ _id: 'cairo', name: 'Cairo' }]);
      cityModel.find.mockReturnValue(chain);

      const names = await service.findCityNamesByIds([
        'cairo',
        'cairo',
        'atlantis',
      ]);

      expect(names).toEqual(new Map([['cairo', 'Cairo']]));
      expect(cityModel.find).toHaveBeenCalledTimes(1);
      expect(cityModel.find).toHaveBeenCalledWith({
        _id: { $in: ['cairo', 'atlantis'] },
      });
      expect(chain.select).toHaveBeenCalledWith({ name: 1 });
    });

    it('does not query for an empty list', async () => {
      await expect(service.findCityNamesByIds([])).resolves.toEqual(new Map());
      expect(cityModel.find).not.toHaveBeenCalled();
    });
  });

  describe('findCountryNamesByIds (ITN-28)', () => {
    it('returns each known country name in one query, de-duplicating the codes', async () => {
      const chain = chainOf([{ _id: 'EG', name: 'Egypt' }]);
      countryModel.find.mockReturnValue(chain);

      const names = await service.findCountryNamesByIds(['EG', 'EG', 'ZZ']);

      expect(names).toEqual(new Map([['EG', 'Egypt']]));
      expect(countryModel.find).toHaveBeenCalledTimes(1);
      expect(countryModel.find).toHaveBeenCalledWith({
        _id: { $in: ['EG', 'ZZ'] },
      });
      expect(chain.select).toHaveBeenCalledWith({ name: 1 });
    });

    it('does not query for an empty list', async () => {
      await expect(service.findCountryNamesByIds([])).resolves.toEqual(
        new Map(),
      );
      expect(countryModel.find).not.toHaveBeenCalled();
    });
  });
});
