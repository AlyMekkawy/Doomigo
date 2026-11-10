import { ConflictException } from '@nestjs/common';
import type { Schema } from 'mongoose';

import { BookingStatus } from '../enums/shared.enums';
import {
  BOOKING_TRANSITIONS,
  assertBookingTransition,
  bookingLifecyclePlugin,
  bookingTransition,
  canTransition,
  sourcesOf,
} from './booking-lifecycle';

const {
  PENDING_PAYMENT: PENDING,
  CONFIRMED,
  COMPLETED,
  EXPIRED,
  CANCELLED,
} = BookingStatus;
const ALL = Object.values(BookingStatus);
const ALLOWED: [BookingStatus, BookingStatus][] = [
  [PENDING, CONFIRMED],
  [PENDING, EXPIRED],
  [CONFIRMED, COMPLETED],
  [CONFIRMED, CANCELLED],
];
const isAllowed = (from: BookingStatus, to: BookingStatus) =>
  ALLOWED.some(([f, t]) => f === from && t === to);

describe('GEN-11 booking lifecycle', () => {
  describe('transition table', () => {
    it('defines every status', () => {
      expect(Object.keys(BOOKING_TRANSITIONS).sort()).toEqual([...ALL].sort());
    });

    it.each(ALL.flatMap((from) => ALL.map((to) => [from, to] as const)))(
      '%s -> %s matches GEN-11',
      (from, to) => {
        expect(canTransition(from, to)).toBe(isAllowed(from, to));
      },
    );

    it('makes Expired, Cancelled and Completed final', () => {
      for (const status of [EXPIRED, CANCELLED, COMPLETED]) {
        expect(BOOKING_TRANSITIONS[status]).toEqual([]);
      }
    });

    it('lists the statuses each status can be reached from', () => {
      expect(sourcesOf(CONFIRMED)).toEqual([PENDING]);
      expect(sourcesOf(EXPIRED)).toEqual([PENDING]);
      expect(sourcesOf(COMPLETED)).toEqual([CONFIRMED]);
      expect(sourcesOf(CANCELLED)).toEqual([CONFIRMED]);
      expect(sourcesOf(PENDING)).toEqual([]);
    });
  });

  describe('assertBookingTransition', () => {
    it('accepts an allowed transition', () => {
      expect(() => assertBookingTransition(CONFIRMED, CANCELLED)).not.toThrow();
    });

    it.each([
      [PENDING, CANCELLED],
      [EXPIRED, CONFIRMED],
      [CANCELLED, CONFIRMED],
      [COMPLETED, CANCELLED],
      [CONFIRMED, EXPIRED],
    ])('rejects %s -> %s with 409 INVALID_STATE_TRANSITION', (from, to) => {
      let error: unknown;
      try {
        assertBookingTransition(from, to);
      } catch (thrown) {
        error = thrown;
      }
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toEqual({
        statusCode: 409,
        code: 'INVALID_STATE_TRANSITION',
        message: expect.any(String),
        details: { status: [`${from} -> ${to} is not allowed`] },
      });
    });
  });

  describe('bookingTransition', () => {
    it('builds the conditional filter and update', () => {
      expect(bookingTransition(PENDING, EXPIRED)).toEqual({
        filter: { status: PENDING },
        set: { status: EXPIRED },
      });
    });

    it('refuses a transition GEN-11 does not allow', () => {
      expect(() => bookingTransition(PENDING, CANCELLED)).toThrow(/GEN-11/);
    });
  });

  describe('bookingLifecyclePlugin', () => {
    type Hook = (this: unknown) => void;
    const hooks = new Map<string, Hook>();
    bookingLifecyclePlugin({
      pre: (name: string, fn: Hook) => hooks.set(name, fn),
    } as unknown as Schema);

    const runUpdate = (hook: string, filter: unknown, update: unknown) => () =>
      hooks.get(hook)!.call({
        getFilter: () => filter,
        getUpdate: () => update,
      });
    const runSave =
      (doc: { isNew: boolean; status: string; modified: boolean }) => () =>
        hooks.get('save')!.call({
          isNew: doc.isNew,
          get: () => doc.status,
          isModified: () => doc.modified,
        });

    it('guards every query that can write a status', () => {
      expect([...hooks.keys()].sort()).toEqual(
        [
          'findOneAndReplace',
          'findOneAndUpdate',
          'replaceOne',
          'save',
          'updateMany',
          'updateOne',
        ].sort(),
      );
    });

    it.each([
      ['$set', { status: PENDING }, { $set: { status: EXPIRED } }],
      [
        'plain field',
        { status: CONFIRMED },
        { status: COMPLETED, completedAt: 1 },
      ],
      [
        '$in of allowed sources',
        { status: { $in: [CONFIRMED] } },
        { $set: { status: CANCELLED } },
      ],
    ])(
      'allows a conditional, allowed transition (%s)',
      (_label, filter, update) => {
        for (const hook of ['updateOne', 'updateMany', 'findOneAndUpdate']) {
          expect(runUpdate(hook, filter, update)).not.toThrow();
        }
      },
    );

    it('allows an upsert that creates a Pending Payment booking', () => {
      expect(
        runUpdate(
          'updateOne',
          { holdId: 1 },
          { $setOnInsert: { status: PENDING } },
        ),
      ).not.toThrow();
    });

    it('ignores updates that do not touch the status', () => {
      expect(
        runUpdate('updateOne', {}, { $set: { paymentStatus: 'PENDING' } }),
      ).not.toThrow();
      expect(runUpdate('updateMany', {}, { $inc: { x: 1 } })).not.toThrow();
    });

    it.each([
      [
        'an unconditional status write',
        {},
        { $set: { status: CANCELLED } },
        /must filter on the current status/,
      ],
      [
        'Pending Payment -> Cancelled',
        { status: PENDING },
        { $set: { status: CANCELLED } },
        /PENDING_PAYMENT -> CANCELLED/,
      ],
      [
        'Expired -> Confirmed',
        { _id: 1, status: EXPIRED },
        { $set: { status: CONFIRMED } },
        /EXPIRED -> CONFIRMED/,
      ],
      [
        'a filter that admits a final status',
        { status: { $in: [CONFIRMED, COMPLETED] } },
        { $set: { status: CANCELLED } },
        /COMPLETED -> CANCELLED/,
      ],
      [
        'a write back to Pending Payment',
        { status: CONFIRMED },
        { $set: { status: PENDING } },
        /CONFIRMED -> PENDING_PAYMENT/,
      ],
      [
        'a filter on a range, not a status',
        { status: { $ne: CANCELLED } },
        { $set: { status: CANCELLED } },
        /must filter/,
      ],
      [
        'an upsert creating a non-Pending booking',
        { holdId: 1 },
        { $setOnInsert: { status: CONFIRMED } },
        /created as PENDING_PAYMENT/,
      ],
      [
        'a pipeline update',
        { status: CONFIRMED },
        [{ $set: { status: COMPLETED } }],
        /pipeline/,
      ],
    ])('rejects %s', (_label, filter, update, message) => {
      expect(runUpdate('updateOne', filter, update)).toThrow(message);
    });

    it('rejects a replacement document that changes the status illegally', () => {
      expect(
        runUpdate('replaceOne', { status: PENDING }, { status: CANCELLED }),
      ).toThrow(/GEN-11/);
      expect(
        runUpdate(
          'findOneAndReplace',
          { status: PENDING },
          { status: CONFIRMED },
        ),
      ).not.toThrow();
    });

    it('requires a new booking to start as Pending Payment', () => {
      expect(
        runSave({ isNew: true, status: PENDING, modified: true }),
      ).not.toThrow();
      expect(
        runSave({ isNew: true, status: CONFIRMED, modified: true }),
      ).toThrow(/created as PENDING_PAYMENT/);
    });

    it('rejects a status change through document.save()', () => {
      expect(
        runSave({ isNew: false, status: CONFIRMED, modified: true }),
      ).toThrow(/conditional update/);
      expect(
        runSave({ isNew: false, status: CONFIRMED, modified: false }),
      ).not.toThrow();
    });
  });
});
