import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import {
  MAX_AMOUNT_MINOR,
  MAX_PASSENGERS_PER_BOOKING,
} from '../../../config/business.constants';
import { FlightSearchSortBy, SortOrder } from '../flights.enums';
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
    expect((await parse({ ...valid, airline: 'MS' })).fields).toEqual([
      'airline',
    ]);
  });
});

describe('SearchFlightsQueryDto price filter and sort (FLT-15)', () => {
  it('has no price range and sorts by departure time ascending by default', async () => {
    const { dto, fields } = await parse(valid);
    expect(fields).toEqual([]);
    expect(dto.minPriceMinor).toBeUndefined();
    expect(dto.maxPriceMinor).toBeUndefined();
    expect(dto).toMatchObject({
      sortBy: FlightSearchSortBy.DEPARTURE_TIME,
      sortOrder: SortOrder.ASC,
    });
  });

  it.each([
    [{ minPriceMinor: '1000' }, { minPriceMinor: 1000 }],
    [{ maxPriceMinor: '5000' }, { maxPriceMinor: 5000 }],
    [
      { minPriceMinor: '1000', maxPriceMinor: '5000' },
      { minPriceMinor: 1000, maxPriceMinor: 5000 },
    ],
    // Inclusive bounds: one exact price is a valid range.
    [
      { minPriceMinor: '2500', maxPriceMinor: '2500' },
      { minPriceMinor: 2500, maxPriceMinor: 2500 },
    ],
    [
      { minPriceMinor: '0', maxPriceMinor: '0' },
      { minPriceMinor: 0, maxPriceMinor: 0 },
    ],
    [
      { maxPriceMinor: String(MAX_AMOUNT_MINOR) },
      { maxPriceMinor: MAX_AMOUNT_MINOR },
    ],
  ])('accepts the price range %j', async (query, expected) => {
    const { dto, fields } = await parse({ ...valid, ...query });
    expect(fields).toEqual([]);
    expect(dto).toMatchObject(expected);
  });

  it.each(
    Object.values(FlightSearchSortBy).flatMap((sortBy) =>
      Object.values(SortOrder).map((sortOrder) => [sortBy, sortOrder]),
    ),
  )('accepts sortBy=%s sortOrder=%s', async (sortBy, sortOrder) => {
    const { dto, fields } = await parse({ ...valid, sortBy, sortOrder });
    expect(fields).toEqual([]);
    expect(dto).toMatchObject({ sortBy, sortOrder });
  });

  it.each([
    [{ minPriceMinor: '-1' }, 'minPriceMinor'],
    [{ maxPriceMinor: '-1' }, 'maxPriceMinor'],
    [{ minPriceMinor: '10.5' }, 'minPriceMinor'],
    [{ maxPriceMinor: 'abc' }, 'maxPriceMinor'],
    [{ maxPriceMinor: String(MAX_AMOUNT_MINOR + 1) }, 'maxPriceMinor'],
    [{ sortBy: 'price' }, 'sortBy'],
    [{ sortBy: 'ARRIVAL_TIME' }, 'sortBy'],
    [{ sortOrder: 'down' }, 'sortOrder'],
  ])('rejects %j on %s', async (query, field) => {
    expect((await parse({ ...valid, ...query })).fields).toEqual([field]);
  });

  it('rejects a minimum above the maximum, on maxPriceMinor', async () => {
    const dto = plainToInstance(SearchFlightsQueryDto, {
      ...valid,
      minPriceMinor: '5001',
      maxPriceMinor: '5000',
    });
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    expect(errors.map((e) => e.property)).toEqual(['maxPriceMinor']);
    expect(Object.values(errors[0].constraints ?? {})).toEqual([
      'maxPriceMinor must be greater than or equal to minPriceMinor',
    ]);
  });

  it('reports only the malformed bound, not the range, when a bound is invalid', async () => {
    expect(
      (await parse({ ...valid, minPriceMinor: 'x', maxPriceMinor: '10' }))
        .fields,
    ).toEqual(['minPriceMinor']);
  });
});

// FLT-12(a) round trip and FLT-12(c) cabin-class filter.
describe('SearchFlightsQueryDto (FLT-12)', () => {
  it('needs neither returnDate nor cabinClass (a one-way search in any cabin)', async () => {
    const { dto, fields } = await parse(valid);
    expect(fields).toEqual([]);
    expect(dto.returnDate).toBeUndefined();
    expect(dto.cabinClass).toBeUndefined();
  });

  it.each(['ECONOMY', 'PREMIUM_ECONOMY', 'BUSINESS', 'FIRST'])(
    'accepts cabinClass %s',
    async (cabinClass) => {
      const { dto, fields } = await parse({ ...valid, cabinClass });
      expect(fields).toEqual([]);
      expect(dto.cabinClass).toBe(cabinClass);
    },
  );

  it('trims and uppercases the cabin class', async () => {
    const { dto, fields } = await parse({
      ...valid,
      cabinClass: ' business ',
    });
    expect(fields).toEqual([]);
    expect(dto.cabinClass).toBe('BUSINESS');
  });

  it.each(['COACH', 'PREMIUM ECONOMY', ''])(
    'rejects cabinClass %j',
    async (cabinClass) => {
      expect((await parse({ ...valid, cabinClass })).fields).toEqual([
        'cabinClass',
      ]);
    },
  );

  it('accepts a returnDate after the departure date, or on the same day', async () => {
    for (const returnDate of ['2026-12-08', '2026-12-01', ' 2027-01-02 ']) {
      const { dto, fields } = await parse({ ...valid, returnDate });
      expect(fields).toEqual([]);
      expect(dto.returnDate).toBe(returnDate.trim());
    }
  });

  it('rejects a returnDate before the departure date, on returnDate', async () => {
    const dto = plainToInstance(SearchFlightsQueryDto, {
      ...valid,
      returnDate: '2026-11-30',
    });
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    expect(errors.map((e) => e.property)).toEqual(['returnDate']);
    expect(Object.values(errors[0].constraints ?? {})).toEqual([
      'returnDate must be on or after departureDate',
    ]);
  });

  it.each(['2026-12-32', '2026-02-30', '08-12-2026', 'tomorrow'])(
    'rejects returnDate %j as not a real date, and only that',
    async (returnDate) => {
      const dto = plainToInstance(SearchFlightsQueryDto, {
        ...valid,
        returnDate,
      });
      const errors = await validate(dto, {
        whitelist: true,
        forbidNonWhitelisted: true,
      });
      expect(errors.map((e) => e.property)).toEqual(['returnDate']);
      expect(Object.values(errors[0].constraints ?? {})).toEqual([
        'returnDate must be a real date in the format YYYY-MM-DD',
      ]);
    },
  );

  it('reports only departureDate when it is malformed and a returnDate is sent', async () => {
    expect(
      (await parse({ ...valid, departureDate: 'x', returnDate: '2026-12-08' }))
        .fields,
    ).toEqual(['departureDate']);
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
