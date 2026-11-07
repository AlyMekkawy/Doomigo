import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

import { ListAirportsQueryDto } from './dto/list-airports-query.dto';
import { ReferenceDataController } from './reference-data.controller';
import {
  AirportReference,
  ReferenceDataService,
} from './reference-data.service';

describe('ReferenceDataController', () => {
  let controller: ReferenceDataController;
  let service: {
    findAllAirports: jest.Mock;
    findAirportById: jest.Mock;
  };

  const sampleAirport: AirportReference = {
    id: 'CAI',
    iataCode: 'CAI',
    name: 'Cairo International Airport',
    cityId: 'cairo',
    countryCode: 'EG',
    city: 'cairo',
    country: 'EG',
    timeZone: 'Africa/Cairo',
  };

  beforeEach(async () => {
    service = {
      findAllAirports: jest.fn(),
      findAirportById: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ReferenceDataController],
      providers: [
        {
          provide: ReferenceDataService,
          useValue: service,
        },
      ],
    }).compile();

    controller = module.get(ReferenceDataController);
  });

  describe('GET /api/airports (findAll)', () => {
    it('returns the predefined list of airports from ReferenceDataService', async () => {
      service.findAllAirports.mockResolvedValue([sampleAirport]);

      const query: ListAirportsQueryDto = { q: 'Cairo' };
      const result = await controller.findAll(query);

      expect(service.findAllAirports).toHaveBeenCalledWith(query);
      expect(result).toEqual([sampleAirport]);
    });

    it('returns empty array when no airports match filter', async () => {
      service.findAllAirports.mockResolvedValue([]);

      const result = await controller.findAll({});

      expect(service.findAllAirports).toHaveBeenCalledWith({});
      expect(result).toEqual([]);
    });
  });

  describe('GET /api/airports/:iataCode (findOne)', () => {
    it('returns the airport matching the IATA code', async () => {
      service.findAirportById.mockResolvedValue(sampleAirport);

      const result = await controller.findOne('CAI');

      expect(service.findAirportById).toHaveBeenCalledWith('CAI');
      expect(result).toEqual(sampleAirport);
    });

    it('propagates NotFoundException when airport is not found', async () => {
      service.findAirportById.mockRejectedValue(
        new NotFoundException({
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'Airport not found',
        }),
      );

      await expect(controller.findOne('ZZZ')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
