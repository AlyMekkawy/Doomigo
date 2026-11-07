import { BadRequestException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';

import { ReferenceDataService } from './reference-data.service';
import { Airport } from './schemas/airport.schema';
import { City } from './schemas/city.schema';

describe('ReferenceDataService', () => {
  let service: ReferenceDataService;
  const cityExec = jest.fn();
  const airportFindExec = jest.fn();
  const airportFindByIdExec = jest.fn();

  const cityModel = { findById: jest.fn() };
  const airportModel = {
    find: jest.fn(),
    findById: jest.fn(),
  };

  const sampleAirport = {
    _id: 'CAI',
    name: 'Cairo International Airport',
    cityId: 'cairo',
    countryCode: 'EG',
    timeZone: 'Africa/Cairo',
  };

  const sampleAirport2 = {
    _id: 'DXB',
    name: 'Dubai International Airport',
    cityId: 'dubai',
    countryCode: 'AE',
    timeZone: 'Asia/Dubai',
  };

  beforeEach(async () => {
    jest.resetAllMocks();

    cityModel.findById.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: cityExec,
    });

    airportModel.find.mockReturnValue({
      sort: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: airportFindExec,
    });

    airportModel.findById.mockReturnValue({
      lean: jest.fn().mockReturnThis(),
      exec: airportFindByIdExec,
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReferenceDataService,
        { provide: getModelToken(City.name), useValue: cityModel },
        { provide: getModelToken(Airport.name), useValue: airportModel },
      ],
    }).compile();

    service = module.get(ReferenceDataService);
  });

  describe('findCityById', () => {
    it('maps a city to its reference fields', async () => {
      cityExec.mockResolvedValue({
        _id: 'cairo',
        countryCode: 'EG',
        timeZone: 'Africa/Cairo',
      });

      await expect(service.findCityById('cairo')).resolves.toEqual({
        id: 'cairo',
        countryCode: 'EG',
        timeZone: 'Africa/Cairo',
      });
      expect(cityModel.findById).toHaveBeenCalledWith('cairo');
    });

    it('reports a missing time zone as null', async () => {
      cityExec.mockResolvedValue({ _id: 'cairo', countryCode: 'EG' });

      const city = await service.findCityById('cairo');

      expect(city?.timeZone).toBeNull();
    });

    it('returns null for an unknown city', async () => {
      cityExec.mockResolvedValue(null);

      await expect(service.findCityById('atlantis')).resolves.toBeNull();
    });
  });

  describe('findAllAirports (FLT-02)', () => {
    it('returns the predefined list of airports sorted by name ascending', async () => {
      airportFindExec.mockResolvedValue([sampleAirport, sampleAirport2]);

      const result = await service.findAllAirports();

      expect(airportModel.find).toHaveBeenCalledWith({});
      expect(result).toEqual([
        {
          id: 'CAI',
          iataCode: 'CAI',
          name: 'Cairo International Airport',
          cityId: 'cairo',
          countryCode: 'EG',
          city: 'cairo',
          country: 'EG',
          timeZone: 'Africa/Cairo',
        },
        {
          id: 'DXB',
          iataCode: 'DXB',
          name: 'Dubai International Airport',
          cityId: 'dubai',
          countryCode: 'AE',
          city: 'dubai',
          country: 'AE',
          timeZone: 'Asia/Dubai',
        },
      ]);
    });

    it('applies query filters for q, countryCode, and cityId', async () => {
      airportFindExec.mockResolvedValue([sampleAirport]);

      const result = await service.findAllAirports({
        q: 'cai',
        countryCode: 'eg',
        cityId: 'CAIRO',
      });

      expect(airportModel.find).toHaveBeenCalledWith(
        expect.objectContaining({
          countryCode: 'EG',
          cityId: 'cairo',
          $or: [
            { _id: expect.any(RegExp) },
            { name: expect.any(RegExp) },
          ],
        }),
      );
      expect(result).toHaveLength(1);
      expect(result[0].iataCode).toBe('CAI');
    });

    it('handles query with special regex characters safely in q', async () => {
      airportFindExec.mockResolvedValue([]);

      await service.findAllAirports({ q: 'a(b[c' });

      expect(airportModel.find).toHaveBeenCalledWith(
        expect.objectContaining({
          $or: [
            { _id: expect.any(RegExp) },
            { name: expect.any(RegExp) },
          ],
        }),
      );
    });
  });

  describe('findAirportById / findAirportByIataCode (FLT-02)', () => {
    it('normalizes IATA code to uppercase and returns the airport', async () => {
      airportFindByIdExec.mockResolvedValue(sampleAirport);

      const result = await service.findAirportById('  cai  ');

      expect(airportModel.findById).toHaveBeenCalledWith('CAI');
      expect(result).toEqual({
        id: 'CAI',
        iataCode: 'CAI',
        name: 'Cairo International Airport',
        cityId: 'cairo',
        countryCode: 'EG',
        city: 'cairo',
        country: 'EG',
        timeZone: 'Africa/Cairo',
      });
    });

    it('delegates findAirportByIataCode to findAirportById', async () => {
      airportFindByIdExec.mockResolvedValue(sampleAirport);

      const result = await service.findAirportByIataCode('CAI');
      expect(result.id).toBe('CAI');
    });

    it('throws 404 NOT_FOUND when airport is not found', async () => {
      airportFindByIdExec.mockResolvedValue(null);

      await expect(service.findAirportById('XYZ')).rejects.toThrow(
        NotFoundException,
      );

      try {
        await service.findAirportById('XYZ');
      } catch (err) {
        expect(err).toBeInstanceOf(NotFoundException);
        const response = (err as NotFoundException).getResponse() as Record<
          string,
          unknown
        >;
        expect(response.statusCode).toBe(404);
        expect(response.code).toBe('NOT_FOUND');
        expect(response.message).toBe('Airport not found');
      }
    });

    it('throws 404 NOT_FOUND when empty code is passed', async () => {
      await expect(service.findAirportById('   ')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('validateAirportsExist (FLT-02 helper for FLT-03 & FLT-11)', () => {
    it('returns empty array when input is empty', async () => {
      await expect(service.validateAirportsExist([])).resolves.toEqual([]);
      expect(airportModel.find).not.toHaveBeenCalled();
    });

    it('returns mapped airports when all IATA codes exist', async () => {
      airportFindExec.mockResolvedValue([sampleAirport, sampleAirport2]);

      const result = await service.validateAirportsExist(['cai', 'DXB']);

      expect(airportModel.find).toHaveBeenCalledWith({
        _id: { $in: ['CAI', 'DXB'] },
      });
      expect(result).toHaveLength(2);
      expect(result.map((a) => a.iataCode)).toEqual(['CAI', 'DXB']);
    });

    it('throws BadRequestException (INVALID_AIRPORT) when any IATA code is missing', async () => {
      airportFindExec.mockResolvedValue([sampleAirport]);

      await expect(
        service.validateAirportsExist(['CAI', 'UNKNOWN']),
      ).rejects.toThrow(BadRequestException);

      try {
        await service.validateAirportsExist(['CAI', 'UNKNOWN']);
      } catch (err) {
        expect(err).toBeInstanceOf(BadRequestException);
        const response = (err as BadRequestException).getResponse() as Record<
          string,
          unknown
        >;
        expect(response.statusCode).toBe(400);
        expect(response.code).toBe('INVALID_AIRPORT');
        expect(response.message).toContain('UNKNOWN');
      }
    });
  });
});
