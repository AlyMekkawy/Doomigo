import { CabinClass } from '../../common/enums/shared.enums';
import { CABIN_SEAT_LETTERS } from '../../config/business.constants';
import { compareSeats, isSeatInCabin, seatLayout } from './seat-map';

describe('seat map (FLT-28)', () => {
  it('has a fixed layout for every cabin class', () => {
    expect(CABIN_SEAT_LETTERS).toEqual({
      FIRST: 'ABCD',
      BUSINESS: 'ABCD',
      PREMIUM_ECONOMY: 'ABCDEF',
      ECONOMY: 'ABCDEF',
    });
    for (const cabinClass of Object.values(CabinClass)) {
      expect(CABIN_SEAT_LETTERS[cabinClass]).toMatch(/^[A-Z]+$/);
    }
  });

  it('generates the rows from the capacity, the last one possibly partial', () => {
    expect(seatLayout(CabinClass.ECONOMY, 180)).toEqual({
      capacity: 180,
      seatLetters: 'ABCDEF',
      rowCount: 30,
    });
    expect(seatLayout(CabinClass.ECONOMY, 8)).toEqual({
      capacity: 8,
      seatLetters: 'ABCDEF',
      rowCount: 2,
    });
    expect(seatLayout(CabinClass.BUSINESS, 1000).rowCount).toBe(250);
  });

  it('accepts exactly the first `capacity` seats of the map', () => {
    expect(isSeatInCabin('1A', CabinClass.ECONOMY, 180)).toBe(true);
    expect(isSeatInCabin('30F', CabinClass.ECONOMY, 180)).toBe(true);
    expect(isSeatInCabin('31A', CabinClass.ECONOMY, 180)).toBe(false);
    // Capacity 8: 1A-1F, 2A, 2B.
    expect(isSeatInCabin('2B', CabinClass.ECONOMY, 8)).toBe(true);
    expect(isSeatInCabin('2C', CabinClass.ECONOMY, 8)).toBe(false);
    expect(isSeatInCabin('1A', CabinClass.FIRST, 1)).toBe(true);
    expect(isSeatInCabin('1B', CabinClass.FIRST, 1)).toBe(false);
    expect(isSeatInCabin('250D', CabinClass.BUSINESS, 1000)).toBe(true);
  });

  it("rejects a letter the class's rows do not have", () => {
    expect(isSeatInCabin('1G', CabinClass.ECONOMY, 180)).toBe(false);
    expect(isSeatInCabin('1E', CabinClass.BUSINESS, 40)).toBe(false);
    expect(isSeatInCabin('1D', CabinClass.BUSINESS, 40)).toBe(true);
  });

  it('rejects anything that is not a row number and a seat letter', () => {
    for (const seat of [
      '0A',
      '01A',
      '1000A',
      'A1',
      '1a',
      '1',
      'A',
      '',
      '1AA',
    ]) {
      expect(isSeatInCabin(seat, CabinClass.ECONOMY, 1000)).toBe(false);
    }
  });

  it('orders seats by row, then letter', () => {
    expect(['10A', '2C', '2A', '1F'].sort(compareSeats)).toEqual([
      '1F',
      '2A',
      '2C',
      '10A',
    ]);
  });
});
