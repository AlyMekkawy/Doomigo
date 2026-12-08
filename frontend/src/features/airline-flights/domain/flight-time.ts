const LOCAL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const DAY_MS = 24 * 60 * 60 * 1000;

function getTimeZoneOffsetMs(instant: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const parts: Record<string, string> = {};
  for (const part of dtf.formatToParts(instant)) {
    parts[part.type] = part.value;
  }

  const rawHour = Number.parseInt(parts.hour, 10);
  const hour = rawHour === 24 ? 0 : rawHour;
  const wallAsUtc = Date.UTC(
    Number.parseInt(parts.year, 10),
    Number.parseInt(parts.month, 10) - 1,
    Number.parseInt(parts.day, 10),
    hour,
    Number.parseInt(parts.minute, 10),
    Number.parseInt(parts.second, 10),
  );
  return wallAsUtc - instant.getTime();
}

function toWallClockString(instant: Date, timeZone: string): string {
  const wall = new Date(instant.getTime() + getTimeZoneOffsetMs(instant, timeZone));
  return wall.toISOString().slice(0, 16);
}

export type LocalTimeResolution =
  | { ok: true; utcMs: number }
  | { ok: false; reason: "FORMAT" | "CALENDAR" | "TIMEZONE" | "SKIPPED_DST" };

/**
 * Converts a YYYY-MM-DDTHH:mm wall-clock string in an IANA time zone into UTC milliseconds,
 * rejecting impossible calendar dates and DST-skipped local times (GEN-06, FLT-03).
 */
export function resolveLocalDateTimeUtcMs(
  localIso: string,
  ianaTimeZone: string,
): LocalTimeResolution {
  const match = LOCAL_DATE_TIME.exec(localIso.trim());
  if (!match) return { ok: false, reason: "FORMAT" };

  const [, y, m, d, h, min] = match;
  const year = Number.parseInt(y, 10);
  const month = Number.parseInt(m, 10);
  const day = Number.parseInt(d, 10);
  const hour = Number.parseInt(h, 10);
  const minute = Number.parseInt(min, 10);

  if (month < 1 || month > 12) return { ok: false, reason: "CALENDAR" };
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > daysInMonth || hour > 23 || minute > 59) {
    return { ok: false, reason: "CALENDAR" };
  }

  try {
    Intl.DateTimeFormat(undefined, { timeZone: ianaTimeZone });
  } catch {
    return { ok: false, reason: "TIMEZONE" };
  }

  const wallClock = Date.UTC(year, month - 1, day, hour, minute);
  const offsets = new Set([
    getTimeZoneOffsetMs(new Date(wallClock - DAY_MS), ianaTimeZone),
    getTimeZoneOffsetMs(new Date(wallClock), ianaTimeZone),
    getTimeZoneOffsetMs(new Date(wallClock + DAY_MS), ianaTimeZone),
  ]);

  const normalized = `${y}-${m}-${d}T${h}:${min}`;
  const matches = [...offsets]
    .map((offset) => new Date(wallClock - offset))
    .filter((candidate) => toWallClockString(candidate, ianaTimeZone) === normalized)
    .sort((a, b) => a.getTime() - b.getTime());

  if (matches.length === 0) return { ok: false, reason: "SKIPPED_DST" };
  return { ok: true, utcMs: matches[0].getTime() };
}

/** Minutes from a local departure to a local arrival, each in its airport's zone; null until both resolve. */
export function flightMinutes(
  departureLocal: string,
  originTimeZone: string | undefined,
  arrivalLocal: string,
  destinationTimeZone: string | undefined,
): number | null {
  if (!originTimeZone || !destinationTimeZone) return null;
  const dep = resolveLocalDateTimeUtcMs(departureLocal, originTimeZone);
  const arr = resolveLocalDateTimeUtcMs(arrivalLocal, destinationTimeZone);
  return dep.ok && arr.ok ? Math.round((arr.utcMs - dep.utcMs) / 60_000) : null;
}
