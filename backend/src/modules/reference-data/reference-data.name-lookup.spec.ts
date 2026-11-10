import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';

import { ReferenceDataService } from './reference-data.service';
import { Airport } from './schemas/airport.schema';
import { City } from './schemas/city.schema';
import { Country } from './schemas/country.schema';

// ITN-21: name lookups used by the public itinerary keyword search. Kept apart from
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
});
