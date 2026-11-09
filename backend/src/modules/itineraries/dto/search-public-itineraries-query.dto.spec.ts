import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { SearchPublicItinerariesQueryDto } from './search-public-itineraries-query.dto';

const parse = async (query: Record<string, unknown>) => {
  const dto = plainToInstance(SearchPublicItinerariesQueryDto, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((error) => error.property) };
};

describe('SearchPublicItinerariesQueryDto (ITN-21)', () => {
  it('keeps the paging defaults and sends no filters when none are given', async () => {
    const { dto, fields } = await parse({});

    expect(fields).toEqual([]);
    expect(dto).toMatchObject({ page: 1, limit: 10 });
    expect(dto.q).toBeUndefined();
  });

  it('trims q, and treats a blank q as not sent', async () => {
    expect((await parse({ q: '  cairo  ' })).dto.q).toBe('cairo');
    const blank = await parse({ q: '   ' });
    expect(blank.fields).toEqual([]);
    expect(blank.dto.q).toBeUndefined();
  });

  it('accepts a 100-character q and rejects 101', async () => {
    expect((await parse({ q: 'a'.repeat(100) })).fields).toEqual([]);
    expect((await parse({ q: 'a'.repeat(101) })).fields).toEqual(['q']);
  });

  it('rejects a repeated q parameter', async () => {
    expect((await parse({ q: ['a', 'b'] })).fields).toEqual(['q']);
  });

  it('converts day counts and checks their range', async () => {
    const { dto, fields } = await parse({ minDays: '2', maxDays: '60' });
    expect(fields).toEqual([]);
    expect(dto).toMatchObject({ minDays: 2, maxDays: 60 });

    expect((await parse({ minDays: '0' })).fields).toEqual(['minDays']);
    expect((await parse({ maxDays: '61' })).fields).toEqual(['maxDays']);
    expect((await parse({ minDays: '1.5' })).fields).toEqual(['minDays']);
  });

  it('accepts maxDays equal to minDays and rejects it below', async () => {
    expect((await parse({ minDays: '3', maxDays: '3' })).fields).toEqual([]);
    expect((await parse({ minDays: '4', maxDays: '3' })).fields).toEqual([
      'maxDays',
    ]);
  });

  it('normalizes countryId and rejects anything but two letters', async () => {
    expect((await parse({ countryId: ' eg ' })).dto.countryId).toBe('EG');
    expect((await parse({ countryId: 'EGY' })).fields).toEqual(['countryId']);
    expect((await parse({ countryId: '1A' })).fields).toEqual(['countryId']);
  });

  it('trims cityId', async () => {
    expect((await parse({ cityId: ' cairo ' })).dto.cityId).toBe('cairo');
  });

  it('still rejects unknown parameters', async () => {
    expect((await parse({ keyword: 'cairo' })).fields).toEqual(['keyword']);
  });
});
