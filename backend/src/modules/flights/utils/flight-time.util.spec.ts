import { BadRequestException } from '@nestjs/common';

import { extractLocalDate, localDateTimeToUtc } from './flight-time.util';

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
      expect(() =>
        localDateTimeToUtc('2026-02-29T10:00', 'UTC'),
      ).toThrow(BadRequestException);
    });

    it('rejects non-existent calendar date 2026-02-30', () => {
      expect(() =>
        localDateTimeToUtc('2026-02-30T10:00', 'Africa/Cairo'),
      ).toThrow(BadRequestException);
    });

    it('rejects non-existent calendar date 2026-04-31 (April has 30 days)', () => {
      expect(() =>
        localDateTimeToUtc('2026-04-31T10:00', 'UTC'),
      ).toThrow(BadRequestException);
    });

    it('rejects invalid month 13', () => {
      expect(() =>
        localDateTimeToUtc('2026-13-01T10:00', 'UTC'),
      ).toThrow(BadRequestException);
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
  });

  describe('extractLocalDate', () => {
    it('extracts YYYY-MM-DD from valid local date-time string', () => {
      expect(extractLocalDate('2026-11-20T10:00')).toBe('2026-11-20');
      expect(extractLocalDate('2027-01-01T23:59')).toBe('2027-01-01');
    });

    it('rejects malformed string or empty input', () => {
      expect(() => extractLocalDate('2026-11-20')).toThrow(
        BadRequestException,
      );
      expect(() => extractLocalDate('')).toThrow(BadRequestException);
    });
  });
});
