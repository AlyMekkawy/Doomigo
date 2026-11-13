import { SortOrder } from '../flights/flights.enums';
import { AvailabilityStatus, HotelSearchSortBy } from './hotels.enums';
import {
  freeNightCondition,
  freeRoomsCoverGuests,
  orderSearchResults,
  priceWithinBounds,
  stayNights,
} from './hotels.service';
import { priceRoom } from '../hotel-bookings/hotel-checkout.service';

describe('freeRoomsCoverGuests (HTL-11)', () => {
  it.each([
    // [free rooms' occupancies, rooms, guests, expected]
    [[2, 2], 1, 2, true],
    [[2, 2], 1, 3, false],
    [[2, 2], 2, 4, true],
    [[2], 2, 2, false],
    [[1, 1, 4], 2, 5, true],
    [[1, 1, 4], 2, 6, false],
    [[1, 4, 1], 2, 5, true],
    [[], 1, 1, false],
  ])(
    '%j, %i room(s), %i guest(s) -> %s',
    (occupancies, rooms, guests, expected) => {
      expect(freeRoomsCoverGuests(occupancies, rooms, guests)).toBe(expected);
    },
  );

  it('does not reorder the caller array', () => {
    const occupancies = [1, 4, 2];
    freeRoomsCoverGuests(occupancies, 1, 1);
    expect(occupancies).toEqual([1, 4, 2]);
  });
});

describe('stayNights', () => {
  it('lists every night from check-in up to, not including, check-out', () => {
    expect(
      stayNights({ checkInDate: '2099-02-27', checkOutDate: '2099-03-02' }),
    ).toEqual(['2099-02-27', '2099-02-28', '2099-03-01']);
  });
});

describe('freeNightCondition (HTL-18)', () => {
  it('counts AVAILABLE nights and HELD nights whose hold has ended', () => {
    const now = new Date('2099-01-01T00:00:00Z');
    expect(freeNightCondition(now)).toEqual({
      $or: [
        { status: AvailabilityStatus.AVAILABLE },
        { status: AvailabilityStatus.HELD, heldUntil: { $lte: now } },
      ],
    });
  });
});

describe('priceRoom (HTL-16)', () => {
  it("charges each night at the room's price per night", () => {
    expect(
      priceRoom(['2099-01-01', '2099-01-02', '2099-01-03'], 12500),
    ).toEqual({
      nights: [
        { localDate: '2099-01-01', priceMinor: 12500 },
        { localDate: '2099-01-02', priceMinor: 12500 },
        { localDate: '2099-01-03', priceMinor: 12500 },
      ],
      subtotalMinor: 37500,
    });
  });
});

describe('priceWithinBounds (HTL-12)', () => {
  it.each([
    // [price, min, max, expected]
    [5000, 5000, 20000, true],
    [20000, 5000, 20000, true],
    [4999, 5000, 20000, false],
    [20001, 5000, 20000, false],
    [7000, 7000, 7000, true],
    [1, undefined, 20000, true],
    [20001, undefined, 20000, false],
    [999999, 5000, undefined, true],
    [4999, 5000, undefined, false],
    [0, undefined, undefined, true],
  ])('%i within [%s, %s] -> %s', (price, minPriceMinor, maxPriceMinor, expected) => {
    expect(priceWithinBounds(price, { minPriceMinor, maxPriceMinor })).toBe(
      expected,
    );
  });
});

describe('orderSearchResults (HTL-12)', () => {
  const hotel = (
    id: string,
    name: string,
    pricePerNightMinor: number,
    avgRating: number,
  ) => ({ id, name, pricePerNightMinor, avgRating });
  const hotels = [
    hotel('h1', 'Cedar', 9000, 4.5),
    hotel('h2', 'Amber', 12000, 3),
    hotel('h3', 'Birch', 9000, 0),
    hotel('h4', 'Delta', 5000, 4.5),
    hotel('h0', 'Amber', 7000, 2),
  ];
  const ids = (list: { id: string }[]) => list.map((item) => item.id);

  it('by name by default (ties by id), and in reverse for DESC', () => {
    expect(ids(orderSearchResults(hotels))).toEqual(['h0', 'h2', 'h3', 'h1', 'h4']);
    expect(
      ids(orderSearchResults(hotels, HotelSearchSortBy.NAME, SortOrder.DESC)),
    ).toEqual(['h4', 'h1', 'h3', 'h2', 'h0']);
  });

  it('by price, ties by name ascending in both directions', () => {
    expect(
      ids(orderSearchResults(hotels, HotelSearchSortBy.PRICE, SortOrder.ASC)),
    ).toEqual(['h4', 'h0', 'h3', 'h1', 'h2']);
    expect(
      ids(orderSearchResults(hotels, HotelSearchSortBy.PRICE, SortOrder.DESC)),
    ).toEqual(['h2', 'h3', 'h1', 'h0', 'h4']);
  });

  it('by rating, unrated (0) lowest, ties by name ascending', () => {
    expect(
      ids(orderSearchResults(hotels, HotelSearchSortBy.RATING, SortOrder.DESC)),
    ).toEqual(['h1', 'h4', 'h2', 'h0', 'h3']);
    expect(
      ids(orderSearchResults(hotels, HotelSearchSortBy.RATING, SortOrder.ASC)),
    ).toEqual(['h3', 'h0', 'h2', 'h1', 'h4']);
  });

  it('does not reorder the caller array', () => {
    const copy = [...hotels];
    orderSearchResults(hotels, HotelSearchSortBy.PRICE);
    expect(hotels).toEqual(copy);
  });
});
