import { CabinClass } from '../../common/enums/shared.enums';
import { CABIN_SEAT_LETTERS } from '../../config/business.constants';

// FLT-28 (SCHEMA.md §5.8): a seat label is a row number (no leading zero) and a seat letter,
// e.g. "14C". Rows start at 1 in every cabin, so a label is unique within a cabin, not a flight.
export const SEAT_LABEL_REGEX = /^[1-9]\d{0,2}[A-Z]$/;

export interface SeatLayout {
  capacity: number;
  seatLetters: string;
  rowCount: number;
}

// A cabin's seat map, generated from its class and seat count: every row has the class's
// letters (CABIN_SEAT_LETTERS) and the last row may be partial (capacity 8 in Economy gives
// 1A-1F, 2A, 2B).
export const seatLayout = (
  cabinClass: CabinClass,
  capacity: number,
): SeatLayout => {
  const seatLetters = CABIN_SEAT_LETTERS[cabinClass];
  return {
    capacity,
    seatLetters,
    rowCount: Math.ceil(capacity / seatLetters.length),
  };
};

// Whether `seat` is one of the `capacity` seats of a cabin of this class.
export const isSeatInCabin = (
  seat: string,
  cabinClass: CabinClass,
  capacity: number,
): boolean => {
  if (!SEAT_LABEL_REGEX.test(seat)) return false;
  const letters = CABIN_SEAT_LETTERS[cabinClass];
  const column = letters.indexOf(seat.slice(-1));
  if (column < 0) return false;
  const row = Number(seat.slice(0, -1));
  return (row - 1) * letters.length + column < capacity;
};

// Seats in map order: by row, then by letter ("2A" before "10A").
export const compareSeats = (a: string, b: string): number =>
  Number(a.slice(0, -1)) - Number(b.slice(0, -1)) ||
  a.slice(-1).localeCompare(b.slice(-1));
