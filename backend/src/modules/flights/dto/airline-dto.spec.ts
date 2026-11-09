import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { CreateAirlineDto } from './create-airline.dto';
import { UpdateAirlineDto } from './update-airline.dto';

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

describe('Airline DTOs (FLT-01)', () => {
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
});
