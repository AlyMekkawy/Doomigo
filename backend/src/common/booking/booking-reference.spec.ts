import {
  BOOKING_REFERENCE_REGEX,
  generateBookingReference,
  isDuplicateReferenceError,
} from './booking-reference';

describe('generateBookingReference (HTL-17)', () => {
  it('returns 6 characters from A-Z and 0-9', () => {
    for (let i = 0; i < 500; i += 1) {
      expect(generateBookingReference()).toMatch(BOOKING_REFERENCE_REGEX);
    }
  });

  it('uses the whole alphabet and does not repeat itself', () => {
    const references = new Set<string>();
    const characters = new Set<string>();
    for (let i = 0; i < 2000; i += 1) {
      const reference = generateBookingReference();
      references.add(reference);
      for (const character of reference) characters.add(character);
    }
    expect(references.size).toBe(2000);
    expect(characters.size).toBe(36);
  });
});

describe('isDuplicateReferenceError', () => {
  it('matches a duplicate key on bookingReference only', () => {
    expect(
      isDuplicateReferenceError({
        code: 11000,
        keyPattern: { bookingReference: 1 },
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
