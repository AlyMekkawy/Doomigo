import { BadRequestException } from '@nestjs/common';

import {
  extractLocalDate,
  localDateTimeToUtc,
  utcToLocalDateTime,
} from './flight-time.util';

describe('FlightTimeUtil', () => {
  describe('localDateTimeToUtc', () => {
    it('correctly converts UTC wall-clock time', () => {
      const utc = localDateTimeToUtc('2026-11-20T10:00', 'UTC');
      expect(utc.toISOString()).toBe('2026-11-20T10:00:00.000Z');
    });

    it('correctly converts Africa/Cairo time (UTC+2 in winter)', () => {
      const utc = localDateTimeToUtc('2026-11-20T10:00', 'Africa/Cairo');
      expect(utc.toISOString()).toBe('2026-11-20T08:00:00.000Z');
    });

    it('correctly converts Europe/London daylight savings (BST = UTC+1 in July)', () => {
      const utc = localDateTimeToUtc('2026-07-15T10:00', 'Europe/London');
      expect(utc.toISOString()).toBe('2026-07-15T09:00:00.000Z');
    });

    it('correctly converts Europe/London standard time (GMT = UTC+0 in December)', () => {
      const utc = localDateTimeToUtc('2026-12-15T10:00', 'Europe/London');
      expect(utc.toISOString()).toBe('2026-12-15T10:00:00.000Z');
    });

    it('correctly converts America/New_York (EST = UTC-5 in January)', () => {
      const utc = localDateTimeToUtc('2026-01-15T10:00', 'America/New_York');
      expect(utc.toISOString()).toBe('2026-01-15T15:00:00.000Z');
    });

    it('correctly converts Asia/Tokyo (UTC+9)', () => {
      const utc = localDateTimeToUtc('2026-05-01T15:00', 'Asia/Tokyo');
      expect(utc.toISOString()).toBe('2026-05-01T06:00:00.000Z');
    });

    it('accepts leap year February 29 (2024)', () => {
      const utc = localDateTimeToUtc('2024-02-29T10:00', 'UTC');
      expect(utc.toISOString()).toBe('2024-02-29T10:00:00.000Z');
    });

    it('rejects non-leap year February 29 (2026)', () => {
      expect(() => localDateTimeToUtc('2026-02-29T10:00', 'UTC')).toThrow(
        BadRequestException,
      );
    });

    it('rejects non-existent calendar date 2026-02-30', () => {
      expect(() =>
        localDateTimeToUtc('2026-02-30T10:00', 'Africa/Cairo'),
      ).toThrow(BadRequestException);
    });

    it('rejects non-existent calendar date 2026-04-31 (April has 30 days)', () => {
      expect(() => localDateTimeToUtc('2026-04-31T10:00', 'UTC')).toThrow(
        BadRequestException,
      );
    });

    it('rejects invalid month 13', () => {
      expect(() => localDateTimeToUtc('2026-13-01T10:00', 'UTC')).toThrow(
        BadRequestException,
      );
    });

    it('rejects invalid hours or minutes', () => {
      expect(() => localDateTimeToUtc('2026-11-20T24:00', 'UTC')).toThrow(
        BadRequestException,
      );
      expect(() => localDateTimeToUtc('2026-11-20T10:60', 'UTC')).toThrow(
        BadRequestException,
      );
    });

    it('rejects malformed localIso string format', () => {
      expect(() => localDateTimeToUtc('2026-11-20', 'UTC')).toThrow(
        BadRequestException,
      );
      expect(() => localDateTimeToUtc('2026/11/20 10:00', 'UTC')).toThrow(
        BadRequestException,
      );
      expect(() => localDateTimeToUtc('', 'UTC')).toThrow(BadRequestException);
    });

    it('rejects invalid IANA time zone identifier', () => {
      expect(() =>
        localDateTimeToUtc('2026-11-20T10:00', 'Mars/Phobos'),
      ).toThrow(BadRequestException);
    });

    const errorOf = (fn: () => unknown) => {
      try {
        fn();
      } catch (error) {
        return (error as BadRequestException).getResponse();
      }
      throw new Error('expected an error');
    };

    it('reports every problem on the given request field (GEN-02)', () => {
      expect(
        errorOf(() =>
          localDateTimeToUtc('2027-02-30T10:00', 'UTC', 'departureLocal'),
        ),
      ).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: {
          departureLocal: [expect.stringContaining('not a real date')],
        },
      });
      expect(
        errorOf(() => localDateTimeToUtc('bad', 'UTC', 'arrivalLocal')),
      ).toMatchObject({ details: { arrivalLocal: [expect.any(String)] } });
    });

    it.each([
      // Clocks go forward: 01:00 -> 02:00 in London, 02:00 -> 03:00 in New York, 00:00 -> 01:00 in Cairo.
      ['2027-03-28T01:30', 'Europe/London'],
      ['2027-03-28T01:00', 'Europe/London'],
      ['2027-03-14T02:15', 'America/New_York'],
    ])('rejects %s in %s: the clocks skip that time', (local, zone) => {
      expect(
        errorOf(() => localDateTimeToUtc(local, zone, 'departureLocal')),
      ).toMatchObject({
        details: {
          departureLocal: [expect.stringContaining('does not exist')],
        },
      });
    });

    it('accepts the minutes either side of a skipped hour', () => {
      expect(
        localDateTimeToUtc('2027-03-28T00:59', 'Europe/London').toISOString(),
      ).toBe('2027-03-28T00:59:00.000Z');
      expect(
        localDateTimeToUtc('2027-03-28T02:00', 'Europe/London').toISOString(),
      ).toBe('2027-03-28T01:00:00.000Z');
    });

    it('takes the first occurrence of a time the clocks repeat (earlier instant)', () => {
      // London clocks go back 02:00 BST -> 01:00 GMT on 2027-10-31: 01:30 happens twice.
      expect(
        localDateTimeToUtc('2027-10-31T01:30', 'Europe/London').toISOString(),
      ).toBe('2027-10-31T00:30:00.000Z');
      // New York: 2027-11-07 01:30 happens at 05:30Z (EDT) and 06:30Z (EST).
      expect(
        localDateTimeToUtc(
          '2027-11-07T01:30',
          'America/New_York',
        ).toISOString(),
      ).toBe('2027-11-07T05:30:00.000Z');
    });

    it('converts across a date line: local date and UTC date can differ', () => {
      expect(
        localDateTimeToUtc('2027-01-01T00:30', 'Asia/Tokyo').toISOString(),
      ).toBe('2026-12-31T15:30:00.000Z');
      expect(
        localDateTimeToUtc(
          '2027-01-01T23:30',
          'America/New_York',
        ).toISOString(),
      ).toBe('2027-01-02T04:30:00.000Z');
    });

    it('accepts midnight and the last minute of a day', () => {
      expect(localDateTimeToUtc('2027-06-01T00:00', 'UTC').toISOString()).toBe(
        '2027-06-01T00:00:00.000Z',
      );
      expect(localDateTimeToUtc('2027-06-01T23:59', 'UTC').toISOString()).toBe(
        '2027-06-01T23:59:00.000Z',
      );
    });
  });

  describe('utcToLocalDateTime', () => {
    it.each([
      ['2027-07-15T09:00:00.000Z', 'Europe/London', '2027-07-15T10:00'],
      ['2027-01-15T15:00:00.000Z', 'America/New_York', '2027-01-15T10:00'],
      ['2026-12-31T15:30:00.000Z', 'Asia/Tokyo', '2027-01-01T00:30'],
    ])('shows %s in %s as %s', (utc, zone, local) => {
      expect(utcToLocalDateTime(new Date(utc), zone)).toBe(local);
    });

    it('round-trips with localDateTimeToUtc for ordinary times', () => {
      for (const zone of [
        'Africa/Cairo',
        'Asia/Dubai',
        'Europe/London',
        'America/New_York',
      ]) {
        const local = '2027-08-20T18:45';
        expect(utcToLocalDateTime(localDateTimeToUtc(local, zone), zone)).toBe(
          local,
        );
      }
    });
  });

  describe('extractLocalDate', () => {
    it('extracts YYYY-MM-DD from valid local date-time string', () => {
      expect(extractLocalDate('2026-11-20T10:00')).toBe('2026-11-20');
      expect(extractLocalDate('2027-01-01T23:59')).toBe('2027-01-01');
    });

    it('rejects malformed string or empty input', () => {
      expect(() => extractLocalDate('2026-11-20')).toThrow(BadRequestException);
      expect(() => extractLocalDate('')).toThrow(BadRequestException);
    });
  });
});
