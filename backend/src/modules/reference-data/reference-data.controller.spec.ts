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
    listAirports: jest.Mock;
    findAirportById: jest.Mock;
  };

  const sampleAirport: AirportReference = {
    iataCode: 'CAI',
    name: 'Cairo International Airport',
    city: { id: 'cairo', name: 'Cairo' },
    country: { code: 'EG', name: 'Egypt' },
    timeZone: 'Africa/Cairo',
  };

  beforeEach(async () => {
    service = {
      listAirports: jest.fn(),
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
    it('returns one page of the predefined airports from ReferenceDataService (GEN-05)', async () => {
      const page = { items: [sampleAirport], page: 1, limit: 10, total: 1 };
      service.listAirports.mockResolvedValue(page);

      const query: ListAirportsQueryDto = { q: 'Cairo', page: 1, limit: 10 };
      const result = await controller.findAll(query);

      expect(service.listAirports).toHaveBeenCalledWith(query);
      expect(result).toEqual(page);
    });

    it('returns an empty page when no airports match the filter', async () => {
      const empty = { items: [], page: 1, limit: 10, total: 0 };
      service.listAirports.mockResolvedValue(empty);

      const result = await controller.findAll({ page: 1, limit: 10 });

      expect(result).toEqual(empty);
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
