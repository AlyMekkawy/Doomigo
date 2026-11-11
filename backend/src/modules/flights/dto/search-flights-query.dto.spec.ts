import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { MAX_PASSENGERS_PER_BOOKING } from '../../../config/business.constants';
import {
  SearchFlightsQueryDto,
  isCalendarDate,
} from './search-flights-query.dto';

// Query strings arrive as strings, exactly as Express hands them to the validation pipe.
const parse = async (query: Record<string, string>) => {
  const dto = plainToInstance(SearchFlightsQueryDto, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property) };
};

const valid = {
  originAirportId: 'CAI',
  destinationAirportId: 'DXB',
  departureDate: '2026-12-01',
  adults: '2',
};

describe('SearchFlightsQueryDto (FLT-11)', () => {
  it('accepts a valid query and converts the numbers', async () => {
    const { dto, fields } = await parse({
      ...valid,
      children: '1',
      infants: '1',
      page: '2',
      limit: '5',
    });
    expect(fields).toEqual([]);
    expect(dto).toMatchObject({
      adults: 2,
      children: 1,
      infants: 1,
      page: 2,
      limit: 5,
    });
  });

  it('defaults children and infants to 0 and the page to 1 of 10', async () => {
    const { dto, fields } = await parse(valid);
    expect(fields).toEqual([]);
    expect(dto).toMatchObject({ children: 0, infants: 0, page: 1, limit: 10 });
  });

  it('trims and uppercases the airport codes', async () => {
    const { dto, fields } = await parse({
      ...valid,
      originAirportId: ' cai ',
      destinationAirportId: 'dxb',
    });
    expect(fields).toEqual([]);
    expect(dto.originAirportId).toBe('CAI');
    expect(dto.destinationAirportId).toBe('DXB');
  });

  it.each([
    'originAirportId',
    'destinationAirportId',
    'departureDate',
    'adults',
  ])('requires %s', async (field) => {
    const query: Record<string, string> = { ...valid };
    delete query[field];
    expect((await parse(query)).fields).toContain(field);
  });

  it.each(['CA', 'CAIR', 'C1I', ''])(
    'rejects the airport code %p',
    async (code) => {
      const { fields } = await parse({ ...valid, originAirportId: code });
      expect(fields).toEqual(['originAirportId']);
    },
  );

  it.each([
    '2026-02-30',
    '2027-02-29',
    '2026-04-31',
    '2026-13-01',
    '2026-12-1',
    '01-12-2026',
    '2026-12-01T10:00',
    'tomorrow',
  ])('rejects the departure date %p', async (departureDate) => {
    const { fields } = await parse({ ...valid, departureDate });
    expect(fields).toEqual(['departureDate']);
  });

  it('accepts 29 February in a leap year', async () => {
    expect(
      (await parse({ ...valid, departureDate: '2028-02-29' })).fields,
    ).toEqual([]);
  });

  it.each([
    ['adults', '0'],
    ['adults', '-1'],
    ['adults', '1.5'],
    ['adults', 'two'],
    ['children', '-1'],
    ['infants', '-1'],
  ])('rejects %s=%p', async (field, value) => {
    expect((await parse({ ...valid, [field]: value })).fields).toContain(field);
  });

  it('rejects more infants than adults', async () => {
    const { fields } = await parse({ ...valid, adults: '1', infants: '2' });
    expect(fields).toEqual(['infants']);
  });

  it(`allows exactly ${MAX_PASSENGERS_PER_BOOKING} passengers and rejects one more`, async () => {
    const atLimit = await parse({
      ...valid,
      adults: '5',
      children: String(MAX_PASSENGERS_PER_BOOKING - 7),
      infants: '2',
    });
    expect(atLimit.fields).toEqual([]);
    const overLimit = await parse({
      ...valid,
      adults: '5',
      children: String(MAX_PASSENGERS_PER_BOOKING - 6),
      infants: '2',
    });
    expect(overLimit.fields).toEqual(['infants']);
  });

  it('rejects an unknown query parameter', async () => {
    expect((await parse({ ...valid, cabinClass: 'ECONOMY' })).fields).toEqual([
      'cabinClass',
    ]);
  });
});

describe('isCalendarDate', () => {
  it('only accepts days that exist', () => {
    expect(isCalendarDate('2026-12-31')).toBe(true);
    expect(isCalendarDate('2026-11-31')).toBe(false);
    expect(isCalendarDate(20261231)).toBe(false);
    expect(isCalendarDate(undefined)).toBe(false);
  });
});
