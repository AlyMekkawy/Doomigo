import {
  BOOKING_REFERENCE_REGEX,
  generateBookingReference,
  isDuplicateReferenceError,
  ticketNumber,
} from './booking-reference';

describe('generateBookingReference (FLT-23, HTL-17)', () => {
  it('returns 6 characters from A-Z and 0-9, covering the whole alphabet', () => {
    const characters = new Set<string>();
    const references = new Set<string>();
    for (let i = 0; i < 2000; i += 1) {
      const reference = generateBookingReference();
      expect(reference).toMatch(BOOKING_REFERENCE_REGEX);
      references.add(reference);
      for (const character of reference) characters.add(character);
    }
    expect(characters.size).toBe(36);
    expect(references.size).toBe(2000);
  });
});

describe('ticketNumber (FLT-23)', () => {
  it('numbers the passengers from 1 after the reference', () => {
    expect(ticketNumber('AB12CD', 0)).toBe('AB12CD-1');
    expect(ticketNumber('AB12CD', 2)).toBe('AB12CD-3');
  });
});

describe('isDuplicateReferenceError', () => {
  it('matches a duplicate key on the reference or a ticket number only', () => {
    expect(
      isDuplicateReferenceError({
        code: 11000,
        keyPattern: { bookingReference: 1 },
      }),
    ).toBe(true);
    expect(
      isDuplicateReferenceError({
        code: 11000,
        keyPattern: { 'passengers.ticketNumber': 1 },
      }),
    ).toBe(true);
    expect(
      isDuplicateReferenceError({
        code: 11000,
        message: 'E11000 duplicate key error index: bookingReference_1',
      }),
    ).toBe(true);
    expect(
      isDuplicateReferenceError({ code: 11000, keyPattern: { _id: 1 } }),
    ).toBe(false);
    expect(isDuplicateReferenceError({ code: 112 })).toBe(false);
    expect(isDuplicateReferenceError(null)).toBe(false);
  });
});
