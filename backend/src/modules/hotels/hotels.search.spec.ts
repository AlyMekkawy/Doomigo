import { SortOrder } from '../../common/enums/shared.enums';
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

describe('priceWithinBounds (HTL-12)', () => {
  it.each([
    // [price, bounds, expected]
    [5000, {}, true],
    [5000, { minPriceMinor: 5000 }, true],
    [4999, { minPriceMinor: 5000 }, false],
    [5000, { maxPriceMinor: 5000 }, true],
    [5001, { maxPriceMinor: 5000 }, false],
    [5000, { minPriceMinor: 5000, maxPriceMinor: 5000 }, true],
    [6000, { minPriceMinor: 5000, maxPriceMinor: 7000 }, true],
    [7001, { minPriceMinor: 5000, maxPriceMinor: 7000 }, false],
    [0, { minPriceMinor: 0 }, true],
  ])('%i within %j -> %s', (price, bounds, expected) => {
    expect(priceWithinBounds(price, bounds)).toBe(expected);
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
    hotel('b', 'Bravo', 9000, 4.5),
    hotel('a', 'Alpha', 5000, 0),
    hotel('d', 'Delta', 5000, 3),
    hotel('c', 'Charlie', 7000, 4.5),
  ];
  const ids = (list: { id: string }[]) => list.map((item) => item.id);

  it.each([
    [HotelSearchSortBy.NAME, SortOrder.ASC, ['a', 'b', 'c', 'd']],
    [HotelSearchSortBy.NAME, SortOrder.DESC, ['d', 'c', 'b', 'a']],
    // Alpha and Delta tie on price: by name, in both directions.
    [HotelSearchSortBy.PRICE, SortOrder.ASC, ['a', 'd', 'c', 'b']],
    [HotelSearchSortBy.PRICE, SortOrder.DESC, ['b', 'c', 'a', 'd']],
    // Unrated Alpha counts as 0; Bravo and Charlie tie on rating: by name.
    [HotelSearchSortBy.RATING, SortOrder.ASC, ['a', 'd', 'b', 'c']],
    [HotelSearchSortBy.RATING, SortOrder.DESC, ['b', 'c', 'd', 'a']],
  ])('%s %s', (sortBy, sortOrder, expected) => {
    expect(ids(orderSearchResults(hotels, sortBy, sortOrder))).toEqual(
      expected,
    );
  });

  it('defaults to name, ascending', () => {
    expect(ids(orderSearchResults(hotels))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('breaks a full tie on name by id', () => {
    const twins = [hotel('y', 'Same', 1, 1), hotel('x', 'Same', 1, 1)];

    expect(
      ids(orderSearchResults(twins, HotelSearchSortBy.PRICE, SortOrder.DESC)),
    ).toEqual(['x', 'y']);
  });

  it('does not reorder the caller array', () => {
    const before = ids(hotels);
    orderSearchResults(hotels, HotelSearchSortBy.PRICE);
    expect(ids(hotels)).toEqual(before);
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
