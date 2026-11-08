import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { ConfirmationQueryDto, assertConfirmed } from './confirmation-query.dto';

// GEN-03: confirmation for routes where only some requests are destructive.
const parse = async (query: Record<string, unknown>) => {
  const dto = plainToInstance(ConfirmationQueryDto, query);
  const errors = await validate(dto);
  return { dto, fields: errors.map((e) => e.property) };
};

describe('ConfirmationQueryDto', () => {
  it.each([
    ['true', true],
    ['false', false],
  ])('reads confirm=%s as a boolean', async (value, expected) => {
    const { dto, fields } = await parse({ confirm: value });

    expect(fields).toEqual([]);
    expect(dto.confirm).toBe(expected);
  });

  it('allows confirm to be left out', async () => {
    const { dto, fields } = await parse({});

    expect(fields).toEqual([]);
    expect(dto.confirm).toBeUndefined();
  });

  it.each(['yes', '1', 'TRUE'])('rejects confirm=%s', async (value) => {
    const { fields } = await parse({ confirm: value });

    expect(fields).toEqual(['confirm']);
  });
});

describe('assertConfirmed', () => {
  it('passes when confirm is true', () => {
    expect(() => assertConfirmed({ confirm: true })).not.toThrow();
  });

  it.each([{}, { confirm: false }, undefined])(
    'throws CONFIRMATION_REQUIRED for %j',
    (query) => {
      expect(() => assertConfirmed(query)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({ code: 'CONFIRMATION_REQUIRED' }),
        }),
      );
    },
  );
});
