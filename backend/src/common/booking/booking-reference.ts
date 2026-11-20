import { randomInt } from 'node:crypto';

// FLT-23 / HTL-17: "generate a unique booking reference". 6 characters [A-Z0-9] (SCHEMA.md
// §5.7), drawn with a cryptographic RNG so references cannot be guessed in sequence. Uniqueness
// is enforced by each booking collection's unique partial index on bookingReference; the caller
// retries with a new reference on a duplicate key.
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
export const BOOKING_REFERENCE_LENGTH = 6;
export const BOOKING_REFERENCE_REGEX = /^[A-Z0-9]{6}$/;
// 36^6 references make more than a few collisions in a row practically impossible.
export const MAX_REFERENCE_ATTEMPTS = 5;

export const generateBookingReference = (): string =>
  Array.from(
    { length: BOOKING_REFERENCE_LENGTH },
    () => ALPHABET[randomInt(ALPHABET.length)],
  ).join('');

// FLT-23: one e-ticket number per passenger: the reference and the passenger's position, so it
// is unique whenever the reference is.
export const ticketNumber = (reference: string, index: number): string =>
  `${reference}-${index + 1}`;

// A MongoDB duplicate-key error on a bookingReference or ticketNumber index.
export const isDuplicateReferenceError = (error: unknown): boolean => {
  const candidate = error as {
    code?: number;
    keyPattern?: Record<string, unknown>;
    message?: string;
  } | null;
  if (candidate?.code !== 11000) return false;
  const keys = candidate.keyPattern ? Object.keys(candidate.keyPattern) : [];
  return keys.length > 0
    ? keys.some((key) => /bookingReference|ticketNumber/.test(key))
    : /bookingReference|ticketNumber/.test(candidate.message ?? '');
};
