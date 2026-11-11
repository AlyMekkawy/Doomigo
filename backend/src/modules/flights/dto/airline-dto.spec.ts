import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { CreateAirlineDto } from './create-airline.dto';
import { UpdateAirlineDto } from './update-airline.dto';
import { UpdateBaggagePolicyDto } from './update-baggage-policy.dto';
import { UpdateCancellationPolicyDto } from './update-cancellation-policy.dto';

const parseCreate = async (payload: Record<string, unknown>) => {
  const dto = plainToInstance(CreateAirlineDto, payload);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property) };
};

const parseUpdate = async (payload: Record<string, unknown>) => {
  const dto = plainToInstance(UpdateAirlineDto, payload);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property) };
};

const parseBaggagePolicy = async (payload: Record<string, unknown>) => {
  const dto = plainToInstance(UpdateBaggagePolicyDto, payload);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property), errors };
};

const parseCancellationPolicy = async (payload: Record<string, unknown>) => {
  const dto = plainToInstance(UpdateCancellationPolicyDto, payload);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property), errors };
};

describe('Airline DTOs (FLT-01, FLT-08, FLT-09)', () => {
  describe('CreateAirlineDto', () => {
    it('validates a complete valid payload and normalizes code to uppercase', async () => {
      const { dto, fields } = await parseCreate({
        name: '  EgyptAir  ',
        code: 'ms',
        description: '  Flag carrier of Egypt  ',
      });

      expect(fields).toEqual([]);
      expect(dto.name).toBe('EgyptAir');
      expect(dto.code).toBe('MS');
      expect(dto.description).toBe('Flag carrier of Egypt');
    });

    it('validates minimal valid payload without description', async () => {
      const { dto, fields } = await parseCreate({
        name: 'Emirates',
        code: 'EK',
      });

      expect(fields).toEqual([]);
      expect(dto.name).toBe('Emirates');
      expect(dto.code).toBe('EK');
      expect(dto.description).toBeUndefined();
    });

    it('rejects missing or empty name', async () => {
      const missing = await parseCreate({ code: 'MS' });
      expect(missing.fields).toContain('name');

      const empty = await parseCreate({ name: '   ', code: 'MS' });
      expect(empty.fields).toContain('name');
    });

    it('rejects invalid airline codes', async () => {
      const cases = ['M', 'MSA', 'M@', '1', '123'];
      for (const code of cases) {
        const { fields } = await parseCreate({ name: 'Valid Name', code });
        expect(fields).toContain('code');
      }
    });

    it('accepts valid 2-character alphanumeric codes', async () => {
      const cases = ['MS', '2A', 'B3', '99', 'ek'];
      for (const code of cases) {
        const { fields, dto } = await parseCreate({ name: 'Valid Name', code });
        expect(fields).toEqual([]);
        expect(dto.code).toBe(code.toUpperCase());
      }
    });

    it('rejects name exceeding 100 characters', async () => {
      const { fields } = await parseCreate({
        name: 'A'.repeat(101),
        code: 'MS',
      });
      expect(fields).toContain('name');
    });

    it('rejects description exceeding 1000 characters', async () => {
      const { fields } = await parseCreate({
        name: 'EgyptAir',
        code: 'MS',
        description: 'D'.repeat(1001),
      });
      expect(fields).toContain('description');
    });
  });

  describe('UpdateAirlineDto', () => {
    it('accepts an empty update payload (all fields optional)', async () => {
      const { dto, fields } = await parseUpdate({});
      expect(fields).toEqual([]);
      expect(dto.name).toBeUndefined();
      expect(dto.code).toBeUndefined();
      expect(dto.description).toBeUndefined();
    });

    it('validates partial updates and normalizes fields', async () => {
      const { dto, fields } = await parseUpdate({
        name: '  Updated Airlines  ',
        code: 'ua',
      });

      expect(fields).toEqual([]);
      expect(dto.name).toBe('Updated Airlines');
      expect(dto.code).toBe('UA');
    });

    it('rejects blank name if provided', async () => {
      const { fields } = await parseUpdate({
        name: '   ',
      });
      expect(fields).toContain('name');
    });

    it('rejects invalid code if provided', async () => {
      const { fields } = await parseUpdate({
        code: 'INVALID',
      });
      expect(fields).toContain('code');
    });
  });

  describe('UpdateBaggagePolicyDto (FLT-08)', () => {
    it('validates a valid baggage policy payload', async () => {
      const { dto, fields } = await parseBaggagePolicy({
        priceMinor: 5000,
        maxExtraBagsPerPassenger: 3,
      });

      expect(fields).toEqual([]);
      expect(dto.priceMinor).toBe(5000);
      expect(dto.maxExtraBagsPerPassenger).toBe(3);
    });

    it('accepts maxExtraBagsPerPassenger equal to 0', async () => {
      const { dto, fields } = await parseBaggagePolicy({
        priceMinor: 1000,
        maxExtraBagsPerPassenger: 0,
      });

      expect(fields).toEqual([]);
      expect(dto.maxExtraBagsPerPassenger).toBe(0);
    });

    it('rejects priceMinor less than 1', async () => {
      const zero = await parseBaggagePolicy({
        priceMinor: 0,
        maxExtraBagsPerPassenger: 2,
      });
      expect(zero.fields).toContain('priceMinor');

      const negative = await parseBaggagePolicy({
        priceMinor: -500,
        maxExtraBagsPerPassenger: 2,
      });
      expect(negative.fields).toContain('priceMinor');
    });

    it('rejects fractional priceMinor', async () => {
      const { fields } = await parseBaggagePolicy({
        priceMinor: 12.34,
        maxExtraBagsPerPassenger: 2,
      });
      expect(fields).toContain('priceMinor');
    });

    it('rejects negative maxExtraBagsPerPassenger', async () => {
      const { fields } = await parseBaggagePolicy({
        priceMinor: 5000,
        maxExtraBagsPerPassenger: -1,
      });
      expect(fields).toContain('maxExtraBagsPerPassenger');
    });

    it('rejects fractional maxExtraBagsPerPassenger', async () => {
      const { fields } = await parseBaggagePolicy({
        priceMinor: 5000,
        maxExtraBagsPerPassenger: 2.5,
      });
      expect(fields).toContain('maxExtraBagsPerPassenger');
    });
  });

  describe('UpdateCancellationPolicyDto (FLT-09)', () => {
    it('validates a valid cancellation policy payload with cancellationTiers', async () => {
      const { dto, fields } = await parseCancellationPolicy({
        cancellationTiers: [
          { daysBeforeDeparture: 7, refundPercent: 100 },
          { daysBeforeDeparture: 1, refundPercent: 50 },
        ],
      });

      expect(fields).toEqual([]);
      expect(dto.cancellationTiers).toHaveLength(2);
    });

    it('validates a valid cancellation policy payload with tiers alias', async () => {
      const { dto, fields } = await parseCancellationPolicy({
        tiers: [
          { daysBeforeDeparture: 14, refundPercent: 100 },
          { daysBeforeDeparture: 3, refundPercent: 60 },
        ],
      });

      expect(fields).toEqual([]);
      expect(dto.tiers).toHaveLength(2);
    });

    it('accepts an empty cancellation tiers array', async () => {
      const { dto, fields } = await parseCancellationPolicy({
        cancellationTiers: [],
      });

      expect(fields).toEqual([]);
      expect(dto.cancellationTiers).toEqual([]);
    });

    it('rejects duplicate daysBeforeDeparture thresholds', async () => {
      const { fields } = await parseCancellationPolicy({
        cancellationTiers: [
          { daysBeforeDeparture: 7, refundPercent: 100 },
          { daysBeforeDeparture: 7, refundPercent: 50 },
        ],
      });

      expect(fields).toContain('cancellationTiers');
    });

    it('rejects negative daysBeforeDeparture', async () => {
      const { fields, errors } = await parseCancellationPolicy({
        cancellationTiers: [{ daysBeforeDeparture: -1, refundPercent: 50 }],
      });

      expect(fields).toContain('cancellationTiers');
      expect(errors[0].children?.[0]?.property).toBe('0');
      expect(errors[0].children?.[0]?.children?.[0]?.property).toBe(
        'daysBeforeDeparture',
      );
    });

    it('rejects fractional daysBeforeDeparture', async () => {
      const { fields } = await parseCancellationPolicy({
        cancellationTiers: [{ daysBeforeDeparture: 3.5, refundPercent: 50 }],
      });

      expect(fields).toContain('cancellationTiers');
    });

    it('rejects refundPercent greater than 100 or less than 0', async () => {
      const over = await parseCancellationPolicy({
        cancellationTiers: [{ daysBeforeDeparture: 3, refundPercent: 101 }],
      });
      expect(over.fields).toContain('cancellationTiers');

      const under = await parseCancellationPolicy({
        cancellationTiers: [{ daysBeforeDeparture: 3, refundPercent: -5 }],
      });
      expect(under.fields).toContain('cancellationTiers');
    });

    it('rejects non-array cancellationTiers', async () => {
      const { fields } = await parseCancellationPolicy({
        cancellationTiers: 'not-an-array',
      });
      expect(fields).toContain('cancellationTiers');
    });

    it('rejects when neither cancellationTiers nor tiers is provided', async () => {
      const { fields } = await parseCancellationPolicy({});
      expect(fields).toContain('cancellationTiers');
    });
  });
});
