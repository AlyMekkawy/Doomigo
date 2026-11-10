import { ConflictException, HttpStatus } from '@nestjs/common';
import type { Schema } from 'mongoose';

import { BookingStatus } from '../enums/shared.enums';

/*
 * GEN-11: the one lifecycle shared by flight bookings and hotel reservations.
 *
 *   PENDING_PAYMENT -> CONFIRMED -> COMPLETED
 *   PENDING_PAYMENT -> EXPIRED       (hold timeout, FLT-22 / HTL-18)
 *   CONFIRMED       -> CANCELLED     (user or provider cancellation)
 *
 * No other transition exists. EXPIRED, CANCELLED and COMPLETED are final. A booking is always
 * created as PENDING_PAYMENT.
 */
export const BOOKING_TRANSITIONS: Readonly<
  Record<BookingStatus, readonly BookingStatus[]>
> = {
  [BookingStatus.PENDING_PAYMENT]: [
    BookingStatus.CONFIRMED,
    BookingStatus.EXPIRED,
  ],
  [BookingStatus.CONFIRMED]: [BookingStatus.COMPLETED, BookingStatus.CANCELLED],
  [BookingStatus.EXPIRED]: [],
  [BookingStatus.CANCELLED]: [],
  [BookingStatus.COMPLETED]: [],
};

export const INITIAL_BOOKING_STATUS = BookingStatus.PENDING_PAYMENT;

export const canTransition = (
  from: BookingStatus,
  to: BookingStatus,
): boolean => BOOKING_TRANSITIONS[from]?.includes(to) ?? false;

// The statuses a booking may be in for `to` to be reached.
export const sourcesOf = (to: BookingStatus): BookingStatus[] =>
  (Object.keys(BOOKING_TRANSITIONS) as BookingStatus[]).filter((from) =>
    canTransition(from, to),
  );

const LABEL: Record<BookingStatus, string> = {
  [BookingStatus.PENDING_PAYMENT]: 'Pending Payment',
  [BookingStatus.CONFIRMED]: 'Confirmed',
  [BookingStatus.COMPLETED]: 'Completed',
  [BookingStatus.EXPIRED]: 'Expired',
  [BookingStatus.CANCELLED]: 'Cancelled',
};

// SCHEMA §5.1 / §10.3: any other transition is 409 INVALID_STATE_TRANSITION.
export const invalidBookingTransition = (
  from: BookingStatus,
  to: BookingStatus,
) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'INVALID_STATE_TRANSITION',
    message: `A ${LABEL[from]} booking cannot become ${LABEL[to]}`,
    details: { status: [`${from} -> ${to} is not allowed`] },
  });

// Throws the 409 unless `from -> to` is allowed.
export const assertBookingTransition = (
  from: BookingStatus,
  to: BookingStatus,
): void => {
  if (!canTransition(from, to)) throw invalidBookingTransition(from, to);
};

// The filter and update of one conditional transition (SCHEMA §5.1): the write only matches a
// booking still in `from`, so concurrent workers cannot apply the same transition twice.
// Calling it with a transition GEN-11 does not allow is a programming error.
export const bookingTransition = (
  from: BookingStatus,
  to: BookingStatus,
): { filter: { status: BookingStatus }; set: { status: BookingStatus } } => {
  if (!canTransition(from, to)) {
    throw new Error(`GEN-11: ${from} -> ${to} is not a booking transition`);
  }
  return { filter: { status: from }, set: { status: to } };
};

// --- Write-time enforcement -------------------------------------------------------------------

const PIPELINE = Symbol('pipeline');

const UPDATE_HOOKS = [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
] as const;

// The status an update writes, if any (plain field, $set or replacement document).
const targetStatusOf = (update: unknown): unknown => {
  if (!update || typeof update !== 'object' || Array.isArray(update)) {
    // Aggregation-pipeline updates are not used for booking status.
    return Array.isArray(update) ? PIPELINE : undefined;
  }
  const doc = update as Record<string, unknown>;
  if ('status' in doc) return doc.status;
  const set = doc.$set as Record<string, unknown> | undefined;
  if (set && 'status' in set) return set.status;
  return undefined;
};

// The status an upsert would create a booking with, if it sets one.
const insertedStatusOf = (update: unknown): unknown => {
  const insert = (update as Record<string, unknown> | null)?.$setOnInsert as
    Record<string, unknown> | undefined;
  return insert && 'status' in insert ? insert.status : undefined;
};

// The statuses a filter restricts the booking to: { status: X } or { status: { $in: [...] } }.
const sourceStatusesOf = (filter: unknown): unknown[] | null => {
  const status = (filter as Record<string, unknown> | null)?.status;
  if (typeof status === 'string') return [status];
  const $in = (status as { $in?: unknown } | null)?.$in;
  return Array.isArray($in) && $in.length > 0 ? $in : null;
};

const lifecycleViolation = (message: string) =>
  new Error(`GEN-11 booking lifecycle: ${message}`);

/*
 * GEN-11 enforced where bookings are written, so no module can bypass the lifecycle:
 * - a new booking starts PENDING_PAYMENT;
 * - an existing booking's status is never changed by document.save() (use a conditional update);
 * - a query update that writes `status: TO` must filter on `status` with only statuses that may
 *   move to TO (e.g. { status: 'CONFIRMED' } to write COMPLETED). That keeps every change a
 *   conditional, allowed transition.
 * A violation is a programming error (500), not a client error.
 */
export function bookingLifecyclePlugin(schema: Schema): void {
  schema.pre('save', function () {
    if (this.isNew) {
      const status = this.get('status') as unknown;
      if (status !== INITIAL_BOOKING_STATUS) {
        throw lifecycleViolation(
          `a booking must be created as ${INITIAL_BOOKING_STATUS}, not ${JSON.stringify(status)}`,
        );
      }
    } else if (this.isModified('status')) {
      throw lifecycleViolation(
        'change a booking status with a conditional update, not document.save()',
      );
    }
  });

  for (const hook of UPDATE_HOOKS) {
    schema.pre(hook, function () {
      const inserted = insertedStatusOf(this.getUpdate());
      if (inserted !== undefined && inserted !== INITIAL_BOOKING_STATUS) {
        throw lifecycleViolation(
          `a booking must be created as ${INITIAL_BOOKING_STATUS}, not ${JSON.stringify(inserted)}`,
        );
      }
      const target = targetStatusOf(this.getUpdate());
      if (target === undefined) return;
      if (target === PIPELINE) {
        throw lifecycleViolation(
          'pipeline updates cannot change a booking status',
        );
      }
      if (!Object.values(BookingStatus).includes(target as BookingStatus)) {
        return; // the schema enum rejects it with a validation error
      }
      const to = target as BookingStatus;
      const from = sourceStatusesOf(this.getFilter());
      if (!from) {
        throw lifecycleViolation(
          `an update to ${to} must filter on the current status (${sourcesOf(to).join(' | ') || 'none'})`,
        );
      }
      const illegal = from.filter(
        (status) => !canTransition(status as BookingStatus, to),
      );
      if (illegal.length > 0) {
        throw lifecycleViolation(
          `${illegal.map(String).join(', ')} -> ${to} is not allowed`,
        );
      }
    });
  }
}
