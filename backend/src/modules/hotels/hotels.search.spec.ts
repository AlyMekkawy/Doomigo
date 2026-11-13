import { AvailabilityStatus } from './hotels.enums';
import {
  freeNightCondition,
  freeRoomsCoverGuests,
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
