import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { CabinClass } from '../../../common/enums/shared.enums';
import { CreateCabinDto } from './create-cabin.dto';
import { CreateFlightDto } from './create-flight.dto';
import { UpdateCabinDto } from './update-cabin.dto';
import { UpdateFlightDto } from './update-flight.dto';

const parseCreateFlight = async (payload: Record<string, unknown>) => {
  const dto = plainToInstance(CreateFlightDto, payload);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property) };
};

const parseCreateCabin = async (payload: Record<string, unknown>) => {
  const dto = plainToInstance(CreateCabinDto, payload);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property) };
};

const parseUpdateCabin = async (payload: Record<string, unknown>) => {
  const dto = plainToInstance(UpdateCabinDto, payload);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property) };
};

const parseUpdateFlight = async (payload: Record<string, unknown>) => {
  const dto = plainToInstance(UpdateFlightDto, payload);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property) };
};

describe('Flight and Cabin DTOs (FLT-03, FLT-04, FLT-05)', () => {
  describe('CreateFlightDto', () => {
    it('validates a complete valid payload and transforms codes to uppercase', async () => {
      const { dto, fields } = await parseCreateFlight({
        flightNumber: 'ms777',
        originAirportId: 'cai',
        destinationAirportId: 'lhr',
        departureLocal: '2026-11-20T10:00',
        arrivalLocal: '2026-11-20T14:30',
      });

      expect(fields).toEqual([]);
      expect(dto.flightNumber).toBe('MS777');
      expect(dto.originAirportId).toBe('CAI');
      expect(dto.destinationAirportId).toBe('LHR');
      expect(dto.departureLocal).toBe('2026-11-20T10:00');
      expect(dto.arrivalLocal).toBe('2026-11-20T14:30');
    });

    it('rejects invalid flightNumber formats', async () => {
      const cases = ['M', '123456789', 'MS 777', 'MS-777'];
      for (const flightNumber of cases) {
        const { fields } = await parseCreateFlight({
          flightNumber,
          originAirportId: 'CAI',
          destinationAirportId: 'LHR',
          departureLocal: '2026-11-20T10:00',
          arrivalLocal: '2026-11-20T14:30',
        });
        expect(fields).toContain('flightNumber');
      }
    });

    it('rejects invalid airport codes (length !== 3 or contains numbers)', async () => {
      const { fields } = await parseCreateFlight({
        flightNumber: 'MS777',
        originAirportId: 'CA',
        destinationAirportId: 'LH1',
        departureLocal: '2026-11-20T10:00',
        arrivalLocal: '2026-11-20T14:30',
      });
      expect(fields).toContain('originAirportId');
      expect(fields).toContain('destinationAirportId');
    });

    it('rejects invalid date-time format in departureLocal / arrivalLocal', async () => {
      const { fields } = await parseCreateFlight({
        flightNumber: 'MS777',
        originAirportId: 'CAI',
        destinationAirportId: 'LHR',
        departureLocal: '2026/11/20 10:00',
        arrivalLocal: 'invalid-time',
      });
      expect(fields).toContain('departureLocal');
      expect(fields).toContain('arrivalLocal');
    });
  });

  describe('CreateCabinDto', () => {
    it('validates a complete valid cabin payload', async () => {
      const { dto, fields } = await parseCreateCabin({
        cabinClass: CabinClass.ECONOMY,
        capacity: 180,
        priceMinor: 25000,
        freeBagCount: 1,
        maxWeightKgPerBag: 23,
      });

      expect(fields).toEqual([]);
      expect(dto.cabinClass).toBe(CabinClass.ECONOMY);
      expect(dto.capacity).toBe(180);
      expect(dto.priceMinor).toBe(25000);
      expect(dto.freeBagCount).toBe(1);
      expect(dto.maxWeightKgPerBag).toBe(23);
    });

    it('rejects invalid cabin class', async () => {
      const { fields } = await parseCreateCabin({
        cabinClass: 'SUPER_FIRST',
        capacity: 10,
        priceMinor: 50000,
      });
      expect(fields).toContain('cabinClass');
    });

    it('rejects capacity < 1 or non-integer', async () => {
      const { fields: zeroFields } = await parseCreateCabin({
        cabinClass: CabinClass.BUSINESS,
        capacity: 0,
        priceMinor: 50000,
      });
      expect(zeroFields).toContain('capacity');

      const { fields: floatFields } = await parseCreateCabin({
        cabinClass: CabinClass.BUSINESS,
        capacity: 10.5,
        priceMinor: 50000,
      });
      expect(floatFields).toContain('capacity');
    });

    it('rejects priceMinor < 1 or non-integer', async () => {
      const { fields } = await parseCreateCabin({
        cabinClass: CabinClass.BUSINESS,
        capacity: 20,
        priceMinor: 0,
      });
      expect(fields).toContain('priceMinor');
    });

    it('rejects negative freeBagCount or non-positive maxWeightKgPerBag', async () => {
      const { fields } = await parseCreateCabin({
        cabinClass: CabinClass.BUSINESS,
        capacity: 20,
        priceMinor: 50000,
        freeBagCount: -1,
        maxWeightKgPerBag: 0,
      });
      expect(fields).toContain('freeBagCount');
      expect(fields).toContain('maxWeightKgPerBag');
    });
  });

  describe('UpdateCabinDto', () => {
    it('accepts an empty update payload (all fields optional)', async () => {
      const { dto, fields } = await parseUpdateCabin({});
      expect(fields).toEqual([]);
      expect(dto.capacity).toBeUndefined();
      expect(dto.priceMinor).toBeUndefined();
    });

    it('validates partial updates', async () => {
      const { dto, fields } = await parseUpdateCabin({
        capacity: 200,
        priceMinor: 28000,
      });
      expect(fields).toEqual([]);
      expect(dto.capacity).toBe(200);
      expect(dto.priceMinor).toBe(28000);
    });

    it('rejects invalid numeric values', async () => {
      const { fields } = await parseUpdateCabin({
        capacity: -5,
        priceMinor: 0,
      });
      expect(fields).toContain('capacity');
      expect(fields).toContain('priceMinor');
    });
  });

  describe('UpdateFlightDto', () => {
    it('accepts an empty update payload', async () => {
      const { fields } = await parseUpdateFlight({});
      expect(fields).toEqual([]);
    });

    it('validates partial flight updates with nested cabin items', async () => {
      const { dto, fields } = await parseUpdateFlight({
        flightNumber: 'ms888',
        originAirportId: 'cai',
        cabins: [
          {
            cabinId: '672d2427a1b2c3d4e5f6a7b8',
            capacity: 200,
          },
        ],
      });

      expect(fields).toEqual([]);
      expect(dto.flightNumber).toBe('MS888');
      expect(dto.originAirportId).toBe('CAI');
      expect(dto.cabins?.[0].capacity).toBe(200);
    });

    it('rejects invalid nested cabin item fields', async () => {
      const { fields } = await parseUpdateFlight({
        cabins: [
          {
            cabinId: 'not-a-mongo-id',
            capacity: -1,
          },
        ],
      });
      expect(fields).toContain('cabins');
    });
  });
});
