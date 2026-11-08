import { BadRequestException } from '@nestjs/common';

/**
 * Computes the millisecond offset between target wall-clock time in timeZone
 * and the given instant.
 */
function getTimeZoneOffsetMs(instant: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const parts = dtf.formatToParts(instant);
  const partMap: Record<string, string> = {};
  for (const p of parts) {
    partMap[p.type] = p.value;
  }

  let hour = parseInt(partMap.hour, 10);
  if (hour === 24) {
    hour = 0;
  }

  const targetAsUtc = Date.UTC(
    parseInt(partMap.year, 10),
    parseInt(partMap.month, 10) - 1,
    parseInt(partMap.day, 10),
    hour,
    parseInt(partMap.minute, 10),
    parseInt(partMap.second, 10),
  );

  return targetAsUtc - instant.getTime();
}

/**
 * Converts a local ISO date-time string (YYYY-MM-DDTHH:mm) in a given IANA time zone
 * to its exact UTC Date instant.
 *
 * Validates format, calendar date reality (e.g. rejects 2026-02-30), and IANA time zone.
 */
export function localDateTimeToUtc(
  localIso: string,
  ianaTimeZone: string,
): Date {
  if (!localIso || typeof localIso !== 'string') {
    throw new BadRequestException('Local date-time string is required');
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(localIso);
  if (!match) {
    throw new BadRequestException(
      `Invalid local date-time format (${localIso}). Expected format: YYYY-MM-DDTHH:mm`,
    );
  }

  const [, yearStr, monthStr, dayStr, hourStr, minStr] = match;
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);
  const day = parseInt(dayStr, 10);
  const hour = parseInt(hourStr, 10);
  const minute = parseInt(minStr, 10);

  if (month < 1 || month > 12) {
    throw new BadRequestException(
      `Invalid month (${monthStr}) in local date-time ${localIso}`,
    );
  }

  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > daysInMonth) {
    throw new BadRequestException(
      `Invalid day (${dayStr}) for month ${monthStr} in year ${yearStr}. Month has ${daysInMonth} days.`,
    );
  }

  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new BadRequestException(
      `Invalid time (${hourStr}:${minStr}) in local date-time ${localIso}`,
    );
  }

  try {
    Intl.DateTimeFormat(undefined, { timeZone: ianaTimeZone });
  } catch {
    throw new BadRequestException(`Invalid IANA time zone: ${ianaTimeZone}`);
  }

  const wallClockUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let date = new Date(wallClockUtc);

  for (let i = 0; i < 3; i++) {
    const offset = getTimeZoneOffsetMs(date, ianaTimeZone);
    const adjusted = new Date(wallClockUtc - offset);
    if (adjusted.getTime() === date.getTime()) {
      break;
    }
    date = adjusted;
  }

  return date;
}

/**
 * Extracts the calendar date (YYYY-MM-DD) from a local date-time ISO string.
 */
export function extractLocalDate(localIso: string): string {
  if (!localIso || typeof localIso !== 'string') {
    throw new BadRequestException('Local date-time string is required');
  }

  const match = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}$/.exec(localIso);
  if (!match) {
    throw new BadRequestException(
      `Invalid local date-time format (${localIso}). Expected format: YYYY-MM-DDTHH:mm`,
    );
  }

  return match[1];
}
