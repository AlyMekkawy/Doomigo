import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { CabinClass } from '../../../common/enums/shared.enums';
import {
  MAX_AMOUNT_MINOR,
  MAX_BAG_WEIGHT_KG,
  MAX_CABIN_SEATS,
  MAX_FREE_BAGS,
} from '../../../config/business.constants';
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

  describe('CreateCabinDto limits (FLT-04)', () => {
    const valid = {
      cabinClass: CabinClass.ECONOMY,
      capacity: 180,
      priceMinor: 25000,
      freeBagCount: 1,
      maxWeightKgPerBag: 23,
    };

    it.each(Object.values(CabinClass))(
      'accepts the %s category',
      async (cabinClass) => {
        expect(
          (await parseCreateCabin({ ...valid, cabinClass })).fields,
        ).toEqual([]);
      },
    );

    it.each([
      'freeBagCount',
      'maxWeightKgPerBag',
      'capacity',
      'priceMinor',
      'cabinClass',
    ])('requires %s, with no default', async (field) => {
      const payload: Record<string, unknown> = { ...valid };
      delete payload[field];
      expect((await parseCreateCabin(payload)).fields).toEqual([field]);
    });

    it('accepts the boundaries: 1 seat, 1 minor unit, 0 free bags, a fractional bag weight and every maximum', async () => {
      expect(
        (
          await parseCreateCabin({
            ...valid,
            capacity: 1,
            priceMinor: 1,
            freeBagCount: 0,
            maxWeightKgPerBag: 0.5,
          })
        ).fields,
      ).toEqual([]);
      expect(
        (
          await parseCreateCabin({
            ...valid,
            capacity: MAX_CABIN_SEATS,
            priceMinor: MAX_AMOUNT_MINOR,
            freeBagCount: MAX_FREE_BAGS,
            maxWeightKgPerBag: MAX_BAG_WEIGHT_KG,
          })
        ).fields,
      ).toEqual([]);
    });

    it('rejects values above the maximums, so huge numbers are a 400 and never reach the database', async () => {
      const { fields } = await parseCreateCabin({
        ...valid,
        capacity: MAX_CABIN_SEATS + 1,
        priceMinor: MAX_AMOUNT_MINOR + 1,
        freeBagCount: MAX_FREE_BAGS + 1,
        maxWeightKgPerBag: MAX_BAG_WEIGHT_KG + 1,
      });
      expect(fields).toEqual([
        'capacity',
        'priceMinor',
        'freeBagCount',
        'maxWeightKgPerBag',
      ]);
    });

    it('rejects non-numbers, numeric strings, NaN, Infinity and fractional counts', async () => {
      const { fields } = await parseCreateCabin({
        ...valid,
        capacity: '180',
        priceMinor: 250.5,
        freeBagCount: 1.5,
        maxWeightKgPerBag: Infinity,
      });
      expect(fields).toEqual([
        'capacity',
        'priceMinor',
        'freeBagCount',
        'maxWeightKgPerBag',
      ]);
      expect(
        (await parseCreateCabin({ ...valid, maxWeightKgPerBag: NaN })).fields,
      ).toEqual(['maxWeightKgPerBag']);
      expect(
        (await parseCreateCabin({ ...valid, capacity: 1e21 })).fields,
      ).toEqual(['capacity']);
    });

    it('rejects negative prices and lowercase or display-name categories', async () => {
      expect(
        (await parseCreateCabin({ ...valid, priceMinor: -1 })).fields,
      ).toEqual(['priceMinor']);
      expect(
        (await parseCreateCabin({ ...valid, cabinClass: 'economy' })).fields,
      ).toEqual(['cabinClass']);
      expect(
        (await parseCreateCabin({ ...valid, cabinClass: 'Premium Economy' }))
          .fields,
      ).toEqual(['cabinClass']);
    });
  });

  describe('CreateFlightDto ownership (FLT-03)', () => {
    it('rejects an airlineId: the airline is always the moderator’s own', async () => {
      const { fields } = await parseCreateFlight({
        airlineId: '672d2427a1b2c3d4e5f6a7b8',
        flightNumber: 'MS777',
        originAirportId: 'CAI',
        destinationAirportId: 'LHR',
        departureLocal: '2030-11-20T10:00',
        arrivalLocal: '2030-11-20T14:30',
      });
      expect(fields).toEqual(['airlineId']);
    });

    it('requires every field', async () => {
      const { fields } = await parseCreateFlight({});
      expect(fields.sort()).toEqual(
        [
          'arrivalLocal',
          'departureLocal',
          'destinationAirportId',
          'flightNumber',
          'originAirportId',
        ].sort(),
      );
    });
  });

  describe('UpdateCabinDto', () => {
    it('rejects null and values above the maximums', async () => {
      expect((await parseUpdateCabin({ capacity: null })).fields).toEqual([
        'capacity',
      ]);
      expect(
        (
          await parseUpdateCabin({
            capacity: MAX_CABIN_SEATS + 1,
            priceMinor: MAX_AMOUNT_MINOR + 1,
          })
        ).fields,
      ).toEqual(['capacity', 'priceMinor']);
    });

    it('rejects baggage and cabin-class changes: only price and seat count are editable', async () => {
      const { fields } = await parseUpdateCabin({
        freeBagCount: 2,
        maxWeightKgPerBag: 32,
        cabinClass: CabinClass.FIRST,
      });
      expect(fields.sort()).toEqual([
        'cabinClass',
        'freeBagCount',
        'maxWeightKgPerBag',
      ]);
    });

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
        originAirportId: 'cai',
        departureLocal: ' 2030-11-20T11:00 ',
        cabins: [
          {
            cabinId: '672d2427a1b2c3d4e5f6a7b8',
            capacity: 200,
            priceMinor: 30000,
          },
        ],
      });

      expect(fields).toEqual([]);
      expect(dto.originAirportId).toBe('CAI');
      expect(dto.departureLocal).toBe('2030-11-20T11:00');
      expect(dto.cabins?.[0]).toMatchObject({
        capacity: 200,
        priceMinor: 30000,
      });
    });

    // FLT-05 lists what is editable: times, cabin prices and seat counts, and airports (without
    // bookings). Anything else is an unknown field.
    it.each([
      ['flightNumber', 'MS888'],
      ['airlineId', '672d2427a1b2c3d4e5f6a7b8'],
      ['status', 'CANCELLED'],
      ['departureUtc', '2030-11-20T08:00:00.000Z'],
    ])('rejects %s, which cannot be edited', async (field, value) => {
      const { fields } = await parseUpdateFlight({ [field]: value });
      expect(fields).toContain(field);
    });

    it('rejects baggage and cabin-class changes inside a cabin item', async () => {
      const { fields } = await parseUpdateFlight({
        cabins: [
          {
            cabinId: '672d2427a1b2c3d4e5f6a7b8',
            freeBagCount: 2,
            cabinClass: CabinClass.FIRST,
          },
        ],
      });
      expect(fields).toContain('cabins');
    });

    it('rejects an empty cabins list and more than four cabins', async () => {
      const item = { cabinId: '672d2427a1b2c3d4e5f6a7b8', capacity: 1 };
      expect((await parseUpdateFlight({ cabins: [] })).fields).toContain(
        'cabins',
      );
      expect(
        (await parseUpdateFlight({ cabins: [item, item, item, item, item] }))
          .fields,
      ).toContain('cabins');
      expect((await parseUpdateFlight({ cabins: 'all' })).fields).toContain(
        'cabins',
      );
    });

    it('rejects times not in YYYY-MM-DDTHH:mm, including seconds and zone suffixes', async () => {
      for (const value of [
        '2030-11-20T11:00:00',
        '2030-11-20T11:00Z',
        '2030-11-20 11:00',
        '20301120T1100',
      ]) {
        const { fields } = await parseUpdateFlight({
          departureLocal: value,
          arrivalLocal: value,
        });
        expect(fields).toEqual(['departureLocal', 'arrivalLocal']);
      }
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
