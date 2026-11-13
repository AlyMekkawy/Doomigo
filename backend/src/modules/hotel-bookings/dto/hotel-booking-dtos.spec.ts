import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { CreateHotelBookingDto } from './create-hotel-booking.dto';
import { SearchHotelsQueryDto } from './search-hotels-query.dto';

const check = async <T extends object>(
  cls: new () => T,
  plain: Record<string, unknown>,
) => {
  const dto = plainToInstance(cls, plain);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((error) => error.property) };
};

// HTL-11: query strings arrive as strings, exactly as Express hands them to the pipe.
describe('SearchHotelsQueryDto (HTL-11)', () => {
  const valid = {
    checkInDate: '2099-01-01',
    checkOutDate: '2099-01-03',
    guests: '2',
  };

  it('accepts a city search, normalizes it and defaults rooms to 1', async () => {
    const { dto, fields } = await check(SearchHotelsQueryDto, {
      ...valid,
      cityId: ' Cairo ',
    });

    expect(fields).toEqual([]);
    expect(dto).toMatchObject({
      cityId: 'cairo',
      guests: 2,
      rooms: 1,
      page: 1,
    });
  });

  it('accepts a country search and uppercases the code', async () => {
    const { dto, fields } = await check(SearchHotelsQueryDto, {
      ...valid,
      countryCode: 'eg',
      rooms: '2',
    });

    expect(fields).toEqual([]);
    expect(dto).toMatchObject({ countryCode: 'EG', rooms: 2 });
  });

  it.each([
    ['neither place', {}],
    ['both places', { cityId: 'cairo', countryCode: 'EG' }],
  ])('rejects %s on cityId', async (_label, place) => {
    const { fields } = await check(SearchHotelsQueryDto, {
      ...valid,
      ...place,
    });

    expect(fields).toContain('cityId');
  });

  it('rejects a country code that is not 2 letters', async () => {
    const { fields } = await check(SearchHotelsQueryDto, {
      ...valid,
      countryCode: 'EGY',
    });

    expect(fields).toEqual(['countryCode']);
  });

  it.each([
    ['checkInDate', { checkInDate: '2099-02-30' }],
    ['checkOutDate', { checkOutDate: '2099-01-01' }],
    ['guests', { guests: '0' }],
    ['guests', { guests: '37' }],
    ['guests', { guests: '1.5' }],
    ['rooms', { rooms: '0' }],
    ['rooms', { rooms: '10' }],
    ['rooms', { rooms: '3' }],
  ])('rejects %s: %j', async (field, override) => {
    const { fields } = await check(SearchHotelsQueryDto, {
      ...valid,
      cityId: 'cairo',
      ...override,
    });

    expect(fields).toEqual([field]);
  });

  it('accepts as many rooms as guests', async () => {
    const { fields } = await check(SearchHotelsQueryDto, {
      ...valid,
      cityId: 'cairo',
      rooms: '2',
    });

    expect(fields).toEqual([]);
  });
});

// HTL-12: price, rating and sort parameters, as query strings.
describe('SearchHotelsQueryDto (HTL-12)', () => {
  const valid = {
    cityId: 'cairo',
    checkInDate: '2099-01-01',
    checkOutDate: '2099-01-03',
    guests: '2',
  };

  it('defaults to sorting by name, ascending, with no price or rating filter', async () => {
    const { dto, fields } = await check(SearchHotelsQueryDto, valid);

    expect(fields).toEqual([]);
    expect(dto).toMatchObject({ sortBy: 'NAME', sortOrder: 'ASC' });
    expect(dto.minPriceMinor).toBeUndefined();
    expect(dto.maxPriceMinor).toBeUndefined();
    expect(dto.minRating).toBeUndefined();
  });

  it.each([
    [{ minPriceMinor: '5000', maxPriceMinor: '20000' }],
    [{ minPriceMinor: '5000' }],
    [{ maxPriceMinor: '20000' }],
    [{ minPriceMinor: '0', maxPriceMinor: '0' }],
    [{ minPriceMinor: '7000', maxPriceMinor: '7000' }],
    [{ minRating: '1' }],
    [{ minRating: '5' }],
    [{ minRating: '4.5' }],
    [{ sortBy: 'PRICE', sortOrder: 'DESC' }],
    [{ sortBy: 'RATING' }],
  ])('accepts %j', async (override) => {
    const { dto, fields } = await check(SearchHotelsQueryDto, {
      ...valid,
      ...override,
    });

    expect(fields).toEqual([]);
    for (const [key, value] of Object.entries(override)) {
      expect(String(dto[key as keyof SearchHotelsQueryDto])).toBe(value);
    }
  });

  it('converts the bounds and rating to numbers', async () => {
    const { dto } = await check(SearchHotelsQueryDto, {
      ...valid,
      minPriceMinor: '5000',
      maxPriceMinor: '20000',
      minRating: '3.5',
    });

    expect(dto.minPriceMinor).toBe(5000);
    expect(dto.maxPriceMinor).toBe(20000);
    expect(dto.minRating).toBe(3.5);
  });

  it.each([
    ['maxPriceMinor', { minPriceMinor: '20001', maxPriceMinor: '20000' }],
    ['minPriceMinor', { minPriceMinor: '-1' }],
    ['minPriceMinor', { minPriceMinor: '10.5' }],
    ['minPriceMinor', { minPriceMinor: 'cheap' }],
    ['maxPriceMinor', { maxPriceMinor: '-5' }],
    ['maxPriceMinor', { maxPriceMinor: '1000000000001' }],
    ['minRating', { minRating: '0' }],
    ['minRating', { minRating: '0.9' }],
    ['minRating', { minRating: '5.1' }],
    ['minRating', { minRating: 'good' }],
    ['sortBy', { sortBy: 'STARS' }],
    ['sortBy', { sortBy: 'price' }],
    ['sortOrder', { sortOrder: 'UP' }],
  ])('rejects %s: %j', async (field, override) => {
    const { fields } = await check(SearchHotelsQueryDto, {
      ...valid,
      ...override,
    });

    expect(fields).toEqual([field]);
  });

  it('a malformed minimum reports only its own error, not min > max', async () => {
    const { fields } = await check(SearchHotelsQueryDto, {
      ...valid,
      minPriceMinor: 'abc',
      maxPriceMinor: '100',
    });

    expect(fields).toEqual(['minPriceMinor']);
  });
});

// HTL-16: the body of POST /api/hotel-bookings.
describe('CreateHotelBookingDto (HTL-16)', () => {
  const roomId = '507f1f77bcf86cd799439011';
  const valid = {
    hotelId: '507f1f77bcf86cd799439012',
    checkInDate: '2099-01-01',
    checkOutDate: '2099-01-03',
    rooms: [{ roomId, adults: 2, childAges: [0, 17] }],
  };

  it('accepts rooms with adults and children aged 0 to 17', async () => {
    const { fields } = await check(CreateHotelBookingDto, valid);

    expect(fields).toEqual([]);
  });

  it('accepts a room of only children when another room has an adult', async () => {
    const { fields } = await check(CreateHotelBookingDto, {
      ...valid,
      rooms: [
        { roomId, adults: 1 },
        { roomId: '507f1f77bcf86cd799439013', adults: 0, childAges: [9] },
      ],
    });

    expect(fields).toEqual([]);
  });

  it.each([
    ['a child aged 18', { adults: 1, childAges: [18] }],
    ['a negative age', { adults: 1, childAges: [-1] }],
    ['a fractional age', { adults: 1, childAges: [3.5] }],
    ['negative adults', { adults: -1 }],
    ['adults as text', { adults: '2' }],
    ['a malformed room id', { roomId: 'room-1', adults: 1 }],
  ])('rejects %s', async (_label, room) => {
    const { fields } = await check(CreateHotelBookingDto, {
      ...valid,
      rooms: [{ roomId, ...room }],
    });

    expect(fields).toEqual(['rooms']);
  });

  it('rejects a reservation without an adult', async () => {
    const { fields } = await check(CreateHotelBookingDto, {
      ...valid,
      rooms: [{ roomId, adults: 0, childAges: [10] }],
    });

    expect(fields).toEqual(['rooms']);
  });

  it('rejects the same room twice, no room, and more than 9 rooms', async () => {
    const twice = await check(CreateHotelBookingDto, {
      ...valid,
      rooms: [
        { roomId, adults: 1 },
        { roomId, adults: 1 },
      ],
    });
    const none = await check(CreateHotelBookingDto, { ...valid, rooms: [] });
    const tooMany = await check(CreateHotelBookingDto, {
      ...valid,
      rooms: Array.from({ length: 10 }, (_, index) => ({
        roomId: `507f1f77bcf86cd7994390${String(index).padStart(2, '0')}`,
        adults: 1,
      })),
    });

    expect(twice.fields).toEqual(['rooms']);
    expect(none.fields).toEqual(['rooms']);
    expect(tooMany.fields).toEqual(['rooms']);
  });

  it.each([
    ['hotelId', { hotelId: 'h1' }],
    ['checkInDate', { checkInDate: 'tomorrow' }],
    ['checkOutDate', { checkOutDate: '2099-01-01' }],
    ['totalMinor', { totalMinor: 100 }],
  ])('rejects %s', async (field, override) => {
    const { fields } = await check(CreateHotelBookingDto, {
      ...valid,
      ...override,
    });

    expect(fields).toEqual([field]);
  });
});
