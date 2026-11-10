import { BadRequestException, HttpStatus } from '@nestjs/common';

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

const LOCAL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const DAY_MS = 24 * 60 * 60 * 1000;

// GEN-02: every problem is reported on the request field it came from.
const fieldError = (field: string, message: string) =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    details: { [field]: [message] },
  });

// The wall-clock time an instant shows in the zone, as YYYY-MM-DDTHH:mm.
export function utcToLocalDateTime(instant: Date, timeZone: string): string {
  const wall = new Date(
    instant.getTime() + getTimeZoneOffsetMs(instant, timeZone),
  );
  return wall.toISOString().slice(0, 16);
}

/**
 * GEN-06: the zone's UTC offset at that instant, as ±HH:mm (e.g. "+02:00", "-05:00", "+05:30").
 * Together with the local time it pins the instant down, even for a local time that happens
 * twice when the clocks go back.
 */
export function utcOffset(instant: Date, timeZone: string): string {
  // Whole minutes: some historical zones have second offsets that no clock shows.
  const minutes = Math.round(getTimeZoneOffsetMs(instant, timeZone) / 60_000);
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${sign}${hh}:${mm}`;
}

// GEN-06: a flight time as the airport's clock shows it.
export interface LocalFlightTime {
  local: string; // YYYY-MM-DDTHH:mm in timeZone
  timeZone: string; // IANA zone of the airport
  utcOffset: string; // ±HH:mm at that instant
}

// GEN-06: an instant shown in an airport's local time zone.
export function toLocalFlightTime(
  instant: Date,
  timeZone: string,
): LocalFlightTime {
  return {
    local: utcToLocalDateTime(instant, timeZone),
    timeZone,
    utcOffset: utcOffset(instant, timeZone),
  };
}

/**
 * FLT-03: converts a date-time entered in an airport's local time (YYYY-MM-DDTHH:mm) to the
 * UTC instant it denotes in that IANA time zone.
 *
 * - Rejects malformed values, impossible calendar dates (2027-02-29, 2026-04-31) and times.
 * - Rejects a local time that never happens in the zone (the hour skipped when clocks go
 *   forward), so a moderator's entry is never silently moved.
 * - A local time that happens twice (the hour repeated when clocks go back) means its first
 *   occurrence, the earlier instant.
 *
 * `field` names the request field in the error (details[field]).
 */
export function localDateTimeToUtc(
  localIso: string,
  ianaTimeZone: string,
  field = 'localDateTime',
): Date {
  const match =
    typeof localIso === 'string' ? LOCAL_DATE_TIME.exec(localIso) : null;
  if (!match) {
    throw fieldError(field, `${field} must match format YYYY-MM-DDTHH:mm`);
  }

  const [, yearStr, monthStr, dayStr, hourStr, minStr] = match;
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);
  const day = parseInt(dayStr, 10);
  const hour = parseInt(hourStr, 10);
  const minute = parseInt(minStr, 10);

  if (month < 1 || month > 12) {
    throw fieldError(field, `${field} has an invalid month (${monthStr})`);
  }
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > daysInMonth) {
    throw fieldError(
      field,
      `${field} is not a real date: ${yearStr}-${monthStr} has ${daysInMonth} days`,
    );
  }
  if (hour > 23 || minute > 59) {
    throw fieldError(
      field,
      `${field} has an invalid time (${hourStr}:${minStr})`,
    );
  }

  try {
    Intl.DateTimeFormat(undefined, { timeZone: ianaTimeZone });
  } catch {
    throw fieldError(field, `Unknown time zone: ${ianaTimeZone}`);
  }

  // The zone's offset a day before and a day after covers every transition near this time;
  // each candidate is kept only if it really shows the entered wall-clock time.
  const wallClock = Date.UTC(year, month - 1, day, hour, minute);
  const offsets = new Set([
    getTimeZoneOffsetMs(new Date(wallClock - DAY_MS), ianaTimeZone),
    getTimeZoneOffsetMs(new Date(wallClock), ianaTimeZone),
    getTimeZoneOffsetMs(new Date(wallClock + DAY_MS), ianaTimeZone),
  ]);
  const matches = [...offsets]
    .map((offset) => new Date(wallClock - offset))
    .filter(
      (candidate) => utcToLocalDateTime(candidate, ianaTimeZone) === localIso,
    )
    .sort((a, b) => a.getTime() - b.getTime());

  if (matches.length === 0) {
    throw fieldError(
      field,
      `${localIso} does not exist in ${ianaTimeZone} (the clocks skip that time)`,
    );
  }
  return matches[0];
}

/**
 * Extracts the calendar date (YYYY-MM-DD) from a local date-time (YYYY-MM-DDTHH:mm).
 */
export function extractLocalDate(
  localIso: string,
  field = 'localDateTime',
): string {
  const match =
    typeof localIso === 'string' ? LOCAL_DATE_TIME.exec(localIso) : null;
  if (!match) {
    throw fieldError(field, `${field} must match format YYYY-MM-DDTHH:mm`);
  }
  return localIso.slice(0, 10);
}
