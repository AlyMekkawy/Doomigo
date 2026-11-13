import { randomInt } from 'node:crypto';

// HTL-17 (and FLT-23 later): "generate a unique booking reference". 6 characters [A-Z0-9]
// (SCHEMA.md §5.7), drawn with a cryptographic RNG so references cannot be guessed in order.
// Uniqueness is enforced by each booking collection's unique partial index on
// bookingReference; the caller retries with a new reference on a duplicate key.
export const BOOKING_REFERENCE_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
export const BOOKING_REFERENCE_LENGTH = 6;
export const BOOKING_REFERENCE_REGEX = /^[A-Z0-9]{6}$/;

export const generateBookingReference = (): string => {
  let reference = '';
  for (let i = 0; i < BOOKING_REFERENCE_LENGTH; i += 1) {
    reference +=
      BOOKING_REFERENCE_ALPHABET[randomInt(BOOKING_REFERENCE_ALPHABET.length)];
  }
  return reference;
};

// A MongoDB duplicate-key error on the bookingReference index.
export const isDuplicateReferenceError = (error: unknown): boolean => {
  const candidate = error as {
    code?: number;
    keyPattern?: Record<string, unknown>;
    message?: string;
  } | null;
  if (candidate?.code !== 11000) return false;
  if (candidate.keyPattern) return 'bookingReference' in candidate.keyPattern;
  return /bookingReference/.test(candidate.message ?? '');
};
