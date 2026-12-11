import { BadRequestException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';

import { ReferenceDataService } from './reference-data.service';
import { Airport } from './schemas/airport.schema';
import { City } from './schemas/city.schema';
import { Country } from './schemas/country.schema';

type Chain = {
  sort: jest.Mock;
  select: jest.Mock;
  lean: jest.Mock;
  exec: jest.Mock;
};

const chainOf = (result: unknown): Chain => {
  const chain = {} as Chain;
  chain.sort = jest.fn(() => chain);
  chain.select = jest.fn(() => chain);
  chain.lean = jest.fn(() => chain);
  chain.exec = jest.fn().mockResolvedValue(result);
  return chain;
};

const CAI = {
  _id: 'CAI',
  name: 'Cairo International Airport',
  cityId: 'cairo',
  countryCode: 'EG',
  timeZone: 'Africa/Cairo',
};
const DXB = {
  _id: 'DXB',
  name: 'Dubai International Airport',
  cityId: 'dubai',
  countryCode: 'AE',
  timeZone: 'Asia/Dubai',
};
const CITIES = [
  { _id: 'cairo', name: 'Cairo' },
  { _id: 'dubai', name: 'Dubai' },
];
const COUNTRIES = [
  { _id: 'EG', name: 'Egypt' },
  { _id: 'AE', name: 'United Arab Emirates' },
];
const CAI_VIEW = {
  iataCode: 'CAI',
  name: 'Cairo International Airport',
  city: { id: 'cairo', name: 'Cairo' },
  country: { code: 'EG', name: 'Egypt' },
  timeZone: 'Africa/Cairo',
};
const DXB_VIEW = {
  iataCode: 'DXB',
  name: 'Dubai International Airport',
  city: { id: 'dubai', name: 'Dubai' },
  country: { code: 'AE', name: 'United Arab Emirates' },
  timeZone: 'Asia/Dubai',
};

describe('ReferenceDataService', () => {
  let service: ReferenceDataService;
  const cityModel = { findById: jest.fn(), find: jest.fn() };
  const countryModel = {
    find: jest.fn(),
    distinct: jest.fn(),
    exists: jest.fn(),
  };
  const airportModel = { find: jest.fn(), findById: jest.fn() };

  // The airport query, then one city and one country lookup for the names.
  const arrangeAirports = (airports: unknown[]) => {
    airportModel.find.mockReturnValue(chainOf(airports));
    cityModel.find.mockReturnValue(chainOf(CITIES));
    countryModel.find.mockReturnValue(chainOf(COUNTRIES));
  };

  const responseOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      return (error as BadRequestException).getResponse() as Record<
        string,
        unknown
      >;
    }
    throw new Error('expected the call to fail');
  };

  beforeEach(async () => {
    jest.resetAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReferenceDataService,
        { provide: getModelToken(City.name), useValue: cityModel },
        { provide: getModelToken(Country.name), useValue: countryModel },
        { provide: getModelToken(Airport.name), useValue: airportModel },
      ],
    }).compile();

    service = module.get(ReferenceDataService);
  });

  describe('findCityById', () => {
    it('maps a city to its reference fields', async () => {
      cityModel.findById.mockReturnValue(
        chainOf({ _id: 'cairo', countryCode: 'EG', timeZone: 'Africa/Cairo' }),
      );

      await expect(service.findCityById('cairo')).resolves.toEqual({
        id: 'cairo',
        countryCode: 'EG',
        timeZone: 'Africa/Cairo',
      });
      expect(cityModel.findById).toHaveBeenCalledWith('cairo');
    });

    it('reports a missing time zone as null', async () => {
      cityModel.findById.mockReturnValue(
        chainOf({ _id: 'cairo', countryCode: 'EG' }),
      );

      const city = await service.findCityById('cairo');

      expect(city?.timeZone).toBeNull();
    });

    it('returns null for an unknown city', async () => {
      cityModel.findById.mockReturnValue(chainOf(null));

      await expect(service.findCityById('atlantis')).resolves.toBeNull();
    });
  });

  describe('findAllAirports (FLT-02)', () => {
    it('returns every airport by name with its city and country names', async () => {
      arrangeAirports([CAI, DXB]);

      const result = await service.findAllAirports();

      expect(airportModel.find).toHaveBeenCalledWith({});
      const query = airportModel.find.mock.results[0].value as Chain;
      expect(query.sort).toHaveBeenCalledWith({ name: 1, _id: 1 });
      expect(cityModel.find).toHaveBeenCalledWith({
        _id: { $in: ['cairo', 'dubai'] },
      });
      expect(countryModel.find).toHaveBeenCalledWith({
        _id: { $in: ['EG', 'AE'] },
      });
      expect(result).toEqual([CAI_VIEW, DXB_VIEW]);
    });

    it('passes the country and city filters through and matches q on code or name', async () => {
      arrangeAirports([CAI]);

      await service.findAllAirports({
        q: 'cai',
        countryCode: 'EG',
        cityId: 'cairo',
      });

      const filter = airportModel.find.mock.calls[0][0] as {
        countryCode: string;
        cityId: string;
        $or: [{ _id: RegExp }, { name: RegExp }];
      };
      expect(filter.countryCode).toBe('EG');
      expect(filter.cityId).toBe('cairo');
      expect(filter.$or[0]._id.test('CAI')).toBe(true);
      expect(filter.$or[1].name.test('Cairo International')).toBe(true);
    });

    it('treats regex characters in q as plain text', async () => {
      arrangeAirports([]);

      await service.findAllAirports({ q: 'a(b[c' });

      const filter = airportModel.find.mock.calls[0][0] as {
        $or: [{ _id: RegExp }];
      };
      expect(filter.$or[0]._id.test('xa(b[cx')).toBe(true);
      expect(filter.$or[0]._id.test('abc')).toBe(false);
    });

    it('skips the name lookups when nothing matches', async () => {
      arrangeAirports([]);

      await expect(service.findAllAirports({ q: 'zzz' })).resolves.toEqual([]);
      expect(cityModel.find).not.toHaveBeenCalled();
      expect(countryModel.find).not.toHaveBeenCalled();
    });

    it('falls back to the ids when a city or country row is missing', async () => {
      airportModel.find.mockReturnValue(chainOf([CAI]));
      cityModel.find.mockReturnValue(chainOf([]));
      countryModel.find.mockReturnValue(chainOf([]));

      const [airport] = await service.findAllAirports();

      expect(airport.city).toEqual({ id: 'cairo', name: 'cairo' });
      expect(airport.country).toEqual({ code: 'EG', name: 'EG' });
    });
  });

  describe('findAirportById (FLT-02)', () => {
    it('looks the code up case-insensitively', async () => {
      airportModel.findById.mockReturnValue(chainOf(CAI));
      cityModel.find.mockReturnValue(chainOf(CITIES));
      countryModel.find.mockReturnValue(chainOf(COUNTRIES));

      await expect(service.findAirportById('  cai ')).resolves.toEqual(
        CAI_VIEW,
      );
      expect(airportModel.findById).toHaveBeenCalledWith('CAI');
    });

    it('returns 404 NOT_FOUND for an unknown code', async () => {
      airportModel.findById.mockReturnValue(chainOf(null));

      const promise = service.findAirportById('XYZ');

      await expect(promise).rejects.toThrow(NotFoundException);
      await expect(responseOf(service.findAirportById('XYZ'))).resolves.toEqual(
        {
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'Airport not found',
        },
      );
    });

    it.each(['', '   ', 'CAIRO', 'C1'])(
      'returns 404 for the malformed code %p without querying',
      async (code) => {
        await expect(service.findAirportById(code)).rejects.toThrow(
          NotFoundException,
        );
        expect(airportModel.findById).not.toHaveBeenCalled();
      },
    );
  });

  describe('validateAirportsExist (FLT-02 rule for FLT-03 and FLT-11)', () => {
    it('returns the airports under the request field names', async () => {
      arrangeAirports([CAI, DXB]);

      const result = await service.validateAirportsExist({
        originAirportId: 'cai',
        destinationAirportId: 'DXB',
      });

      expect(airportModel.find).toHaveBeenCalledWith({
        _id: { $in: ['CAI', 'DXB'] },
      });
      expect(result).toEqual({
        originAirportId: CAI_VIEW,
        destinationAirportId: DXB_VIEW,
      });
    });

    it('looks a repeated code up once', async () => {
      arrangeAirports([CAI]);

      await service.validateAirportsExist({ a: 'CAI', b: 'cai' });

      expect(airportModel.find).toHaveBeenCalledWith({
        _id: { $in: ['CAI'] },
      });
    });

    it('rejects unknown or malformed codes with 400 VALIDATION_FAILED on their own fields', async () => {
      arrangeAirports([CAI]);

      const response = await responseOf(
        service.validateAirportsExist({
          originAirportId: 'CAI',
          destinationAirportId: 'ZZZ',
          stopoverAirportId: 'not-a-code',
        }),
      );

      expect(response).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: {
          destinationAirportId: [
            'Airport is not in the predefined airport list',
          ],
          stopoverAirportId: ['Airport is not in the predefined airport list'],
        },
      });
      expect(airportModel.find).toHaveBeenCalledWith({
        _id: { $in: ['CAI', 'ZZZ'] },
      });
    });

    it('does not query when no code is well-formed', async () => {
      await expect(
        service.validateAirportsExist({ originAirportId: '' }),
      ).rejects.toThrow(BadRequestException);
      expect(airportModel.find).not.toHaveBeenCalled();
    });
  });

  describe('findAirportTimeZones (GEN-06)', () => {
    it('returns each known airport zone by code from one query, without place names', async () => {
      const chain = chainOf([
        { _id: 'CAI', timeZone: 'Africa/Cairo' },
        { _id: 'DXB', timeZone: 'Asia/Dubai' },
      ]);
      airportModel.find.mockReturnValue(chain);

      const zones = await service.findAirportTimeZones([
        'cai',
        'DXB',
        'CAI',
        'ZZZ',
      ]);

      expect(airportModel.find).toHaveBeenCalledTimes(1);
      expect(airportModel.find).toHaveBeenCalledWith({
        _id: { $in: ['CAI', 'DXB', 'ZZZ'] },
      });
      expect(chain.select).toHaveBeenCalledWith({ timeZone: 1 });
      expect(cityModel.find).not.toHaveBeenCalled();
      expect(countryModel.find).not.toHaveBeenCalled();
      expect(zones).toEqual(
        new Map([
          ['CAI', 'Africa/Cairo'],
          ['DXB', 'Asia/Dubai'],
        ]),
      );
    });

    it('does not query when no code is well-formed', async () => {
      await expect(
        service.findAirportTimeZones(['', 'not-a-code']),
      ).resolves.toEqual(new Map());
      expect(airportModel.find).not.toHaveBeenCalled();
    });
  });

  describe('supported currencies (GEN-12, ACC-09)', () => {
    it("lists the countries' currencies plus the booking currency, sorted and unique", async () => {
      countryModel.distinct.mockReturnValue(chainOf(['EGP', 'AED', 'USD']));

      await expect(service.findSupportedCurrencies()).resolves.toEqual([
        'AED',
        'EGP',
        'USD',
      ]);
      expect(countryModel.distinct).toHaveBeenCalledWith('currency');
    });

    it('always includes the booking currency, even with no countries seeded', async () => {
      countryModel.distinct.mockReturnValue(chainOf([]));

      await expect(service.findSupportedCurrencies()).resolves.toEqual(['EGP']);
    });

    it("accepts a seeded country's currency and the booking currency, nothing else", async () => {
      countryModel.exists.mockReturnValueOnce(chainOf({ _id: 'EG' }));
      await expect(service.isSupportedCurrency('EGP')).resolves.toBe(true);

      await expect(service.isSupportedCurrency('USD')).resolves.toBe(true);
      expect(countryModel.exists).toHaveBeenCalledTimes(1);

      countryModel.exists.mockReturnValueOnce(chainOf(null));
      await expect(service.isSupportedCurrency('ZZZ')).resolves.toBe(false);
    });
  });

  describe('findCitiesByIds (ITN-01)', () => {
    it('looks every city up once and keys the result by id', async () => {
      cityModel.find.mockReturnValue(
        chainOf([
          { _id: 'cairo', countryCode: 'EG', timeZone: 'Africa/Cairo' },
          { _id: 'dubai', countryCode: 'AE' },
        ]),
      );

      const cities = await service.findCitiesByIds(['cairo', 'dubai', 'cairo']);

      expect(cityModel.find).toHaveBeenCalledWith({
        _id: { $in: ['cairo', 'dubai'] },
      });
      expect(cities.get('cairo')).toEqual({
        id: 'cairo',
        countryCode: 'EG',
        timeZone: 'Africa/Cairo',
      });
      expect(cities.get('dubai')?.timeZone).toBeNull();
    });

    it('skips the query for an empty list', async () => {
      await expect(service.findCitiesByIds([])).resolves.toEqual(new Map());
      expect(cityModel.find).not.toHaveBeenCalled();
    });
  });

  describe('findExistingCountryIds (ITN-01)', () => {
    it('looks up each code once and returns the ones that exist', async () => {
      countryModel.find.mockReturnValue(
        chainOf([{ _id: 'EG' }, { _id: 'AE' }]),
      );

      const found = await service.findExistingCountryIds([
        'EG',
        'EG',
        'AE',
        'ZZ',
      ]);

      expect(countryModel.find).toHaveBeenCalledWith({
        _id: { $in: ['EG', 'AE', 'ZZ'] },
      });
      expect(found).toEqual(new Set(['EG', 'AE']));
    });

    it('skips the query for an empty list', async () => {
      await expect(service.findExistingCountryIds([])).resolves.toEqual(
        new Set(),
      );
      expect(countryModel.find).not.toHaveBeenCalled();
    });
  });
});
