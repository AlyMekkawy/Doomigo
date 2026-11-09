import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { ListAirportsQueryDto } from './list-airports-query.dto';

const parse = async (query: Record<string, string>) => {
  const dto = plainToInstance(ListAirportsQueryDto, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property) };
};

describe('ListAirportsQueryDto (FLT-02)', () => {
  it('accepts an empty query', async () => {
    const { dto, fields } = await parse({});

    expect(fields).toEqual([]);
    expect(dto.q).toBeUndefined();
    expect(dto.countryCode).toBeUndefined();
    expect(dto.cityId).toBeUndefined();
  });

  it('trims q and normalizes countryCode and cityId', async () => {
    const { dto, fields } = await parse({
      q: '  cai  ',
      countryCode: '  eg  ',
      cityId: '  Cairo  ',
    });

    expect(fields).toEqual([]);
    expect(dto.q).toBe('cai');
    expect(dto.countryCode).toBe('EG');
    expect(dto.cityId).toBe('cairo');
  });

  it.each(['EGY', 'E', 'E1', ''])(
    'rejects the country code %p (2 letters required)',
    async (countryCode) => {
      const { fields } = await parse({ countryCode });

      expect(fields).toEqual(['countryCode']);
    },
  );

  it('rejects a q or cityId over 100 characters', async () => {
    const { fields } = await parse({
      q: 'a'.repeat(101),
      cityId: 'b'.repeat(101),
    });

    expect(fields.sort()).toEqual(['cityId', 'q']);
  });

  it('rejects an unknown query parameter', async () => {
    const { fields } = await parse({ sort: 'name' });

    expect(fields).toEqual(['sort']);
  });
});
