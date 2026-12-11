import { resolveLocalDateTimeUtcMs } from "./flight-time.ts";
import { CABIN_CLASS_LABELS, CABIN_CLASS_ORDER } from "./flight.rules.ts";
import type {
  AirlineFlight,
  CabinClass,
  CabinInventory,
  CreateCabinInput,
  CreateFlightInput,
  UpdateFlightInput,
} from "./flight.types.ts";

export const FLIGHT_NUMBER_REGEX = /^[A-Za-z0-9]{2,8}$/;
export const IATA_CODE_REGEX = /^[A-Za-z]{3}$/;
export const MAX_CABIN_SEATS = 1000;
export const MAX_AMOUNT_MINOR = 1_000_000_000_000;
export const MAX_FREE_BAGS = 10;
export const MAX_BAG_WEIGHT_KG = 100;
/** Fares are saved in the backend's BOOKING_CURRENCY, EGP by default; change both together (as rooms' PRICE_CURRENCY). */
export const FARE_CURRENCY = "EGP";

export type FlightFormField =
  | "flightNumber"
  | "originAirportId"
  | "destinationAirportId"
  | "departureLocal"
  | "arrivalLocal";

export type FlightFormDraft = Record<FlightFormField, string> & {
  originTimeZone?: string;
  destinationTimeZone?: string;
};

export type CabinFormField =
  | "cabinClass"
  | "capacity"
  | "price"
  | "freeBagCount"
  | "maxWeightKgPerBag";

export type CabinFormDraft = {
  key: string;
  cabinClass: string;
  capacity: string;
  price: string;
  freeBagCount: string;
  maxWeightKgPerBag: string;
};

export type FlightValidationResult = {
  errors: Partial<Record<FlightFormField, string>>;
  value?: CreateFlightInput;
};

export type CabinValidationResult = {
  errors: Partial<Record<CabinFormField, string>>;
  value?: CreateCabinInput;
};

const PRICE_REGEX = /^\d+(?:\.\d{1,2})?$/;

/** Converts a major-unit price string (e.g. "250" or "250.50") to integer minor units. */
export function parsePriceToMinor(raw: string): number | null {
  const trimmed = raw.trim();
  if (!PRICE_REGEX.test(trimmed)) return null;
  const [whole, frac = ""] = trimmed.split(".");
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(minor) || minor < 1 || minor > MAX_AMOUNT_MINOR) return null;
  return minor;
}

export function parseWholeInt(raw: string, min: number, max: number): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

function parsePositiveNumber(raw: string, min: number, max: number): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

const LOCAL_TIME_MESSAGES: Record<"FORMAT" | "CALENDAR" | "TIMEZONE" | "SKIPPED_DST", string> = {
  FORMAT: "Enter a date and time.",
  CALENDAR: "Enter a real calendar date and time.",
  TIMEZONE: "Choose an airport with a valid time zone.",
  SKIPPED_DST: "That local time does not exist in this airport's time zone (DST jump).",
};

/** Validates flight schedule inputs against FLT-03 and GEN-06 rules. */
export function validateFlightFormDraft(
  draft: FlightFormDraft,
  options: { nowMs?: number } = {},
): FlightValidationResult {
  const errors: Partial<Record<FlightFormField, string>> = {};
  const nowMs = options.nowMs ?? Date.now();

  const flightNumber = draft.flightNumber.trim().toUpperCase();
  if (!flightNumber) {
    errors.flightNumber = "Enter a flight number.";
  } else if (!FLIGHT_NUMBER_REGEX.test(flightNumber)) {
    errors.flightNumber = "Use 2 to 8 letters or digits (e.g. MS777).";
  }

  const originAirportId = draft.originAirportId.trim().toUpperCase();
  if (!IATA_CODE_REGEX.test(originAirportId)) {
    errors.originAirportId = "Choose a departure airport.";
  }

  const destinationAirportId = draft.destinationAirportId.trim().toUpperCase();
  if (!IATA_CODE_REGEX.test(destinationAirportId)) {
    errors.destinationAirportId = "Choose an arrival airport.";
  } else if (originAirportId && originAirportId === destinationAirportId) {
    errors.destinationAirportId = "Departure and arrival airports must be different.";
  }

  const departureLocal = draft.departureLocal.trim();
  const arrivalLocal = draft.arrivalLocal.trim();
  const originTz = draft.originTimeZone?.trim() || "UTC";
  const destTz = draft.destinationTimeZone?.trim() || "UTC";

  const depRes = resolveLocalDateTimeUtcMs(departureLocal, originTz);
  if (!depRes.ok) {
    errors.departureLocal = LOCAL_TIME_MESSAGES[depRes.reason];
  } else if (depRes.utcMs <= nowMs) {
    errors.departureLocal = "Departure must be in the future.";
  }

  const arrRes = resolveLocalDateTimeUtcMs(arrivalLocal, destTz);
  if (!arrRes.ok) {
    errors.arrivalLocal = LOCAL_TIME_MESSAGES[arrRes.reason];
  } else if (depRes.ok && arrRes.utcMs <= depRes.utcMs) {
    errors.arrivalLocal = "Arrival must be after departure (compared in UTC).";
  }

  if (Object.keys(errors).length > 0) return { errors };

  return {
    errors,
    value: {
      flightNumber,
      originAirportId,
      destinationAirportId,
      departureLocal,
      arrivalLocal,
    },
  };
}

/** Validates one cabin draft against FLT-04 constraints. */
export function validateCabinDraft(
  draft: CabinFormDraft,
  duplicateClass = false,
): CabinValidationResult {
  const errors: Partial<Record<CabinFormField, string>> = {};
  const cabinClass = draft.cabinClass as CabinClass;

  if (!CABIN_CLASS_ORDER.includes(cabinClass)) {
    errors.cabinClass = "Choose a cabin class.";
  } else if (duplicateClass) {
    errors.cabinClass = `${CABIN_CLASS_LABELS[cabinClass]} is already added.`;
  }

  const capacity = parseWholeInt(draft.capacity, 1, MAX_CABIN_SEATS);
  if (capacity === null) {
    errors.capacity = `Enter a whole number from 1 to ${MAX_CABIN_SEATS}.`;
  }

  const priceMinor = parsePriceToMinor(draft.price);
  if (priceMinor === null) {
    errors.price = "Enter a valid fare greater than 0 (up to 2 decimal places).";
  }

  const freeBagCount = parseWholeInt(draft.freeBagCount, 0, MAX_FREE_BAGS);
  if (freeBagCount === null) {
    errors.freeBagCount = `Enter a whole number from 0 to ${MAX_FREE_BAGS}.`;
  }

  const maxWeightKgPerBag = parsePositiveNumber(draft.maxWeightKgPerBag, 0.1, MAX_BAG_WEIGHT_KG);
  if (maxWeightKgPerBag === null) {
    errors.maxWeightKgPerBag = `Enter a weight from 0.1 to ${MAX_BAG_WEIGHT_KG} kg.`;
  }

  if (Object.keys(errors).length > 0) return { errors };

  return {
    errors,
    value: {
      cabinClass,
      capacity: capacity!,
      priceMinor: priceMinor!,
      freeBagCount: freeBagCount!,
      maxWeightKgPerBag: maxWeightKgPerBag!,
    },
  };
}

/** Validates a list of cabin drafts, ensuring at least one cabin and unique cabin classes (FLT-04). */
export function validateCabinDrafts(drafts: readonly CabinFormDraft[]): {
  hasErrors: boolean;
  listError?: string;
  byKey: Record<string, Partial<Record<CabinFormField, string>>>;
  values: CreateCabinInput[];
} {
  if (drafts.length === 0) {
    return {
      hasErrors: true,
      listError: "Add at least one cabin category with seats and a fare.",
      byKey: {},
      values: [],
    };
  }

  const seen = new Set<string>();
  const byKey: Record<string, Partial<Record<CabinFormField, string>>> = {};
  const values: CreateCabinInput[] = [];
  let hasErrors = false;

  for (const draft of drafts) {
    const isDuplicate = Boolean(draft.cabinClass) && seen.has(draft.cabinClass);
    if (draft.cabinClass) seen.add(draft.cabinClass);

    const res = validateCabinDraft(draft, isDuplicate);
    byKey[draft.key] = res.errors;
    if (Object.keys(res.errors).length > 0) {
      hasErrors = true;
    } else if (res.value) {
      values.push(res.value);
    }
  }

  return { hasErrors, byKey, values };
}

/** Returns the first unused cabin class in canonical order, or null when all 4 exist. */
export function nextAvailableCabinClass(usedClasses: readonly string[]): CabinClass | null {
  const used = new Set(usedClasses);
  return CABIN_CLASS_ORDER.find((c) => !used.has(c)) ?? null;
}

/** Seats booked or held in a cabin; FLT-05 forbids a seat count below it. */
export const seatsTaken = (cabin: CabinInventory): number => cabin.capacity - cabin.seatsAvailable;

/** A saved fare in minor units as the fare field shows it: "250" or "250.50". */
export const priceInputFromMinor = (minor: number): string =>
  minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2);

export type CabinEditDraft = { capacity: string; price: string };

export type FlightEditDraft = {
  originAirport: { iataCode: string; timeZone: string } | null;
  destinationAirport: { iataCode: string; timeZone: string } | null;
  departureLocal: string;
  arrivalLocal: string;
  /** Edited cabins by cabin id; a cabin missing here keeps its saved values. */
  cabins: Record<string, CabinEditDraft>;
};

export type FlightEditResult = {
  errors: Partial<Record<FlightFormField, string>>;
  cabinErrors: Record<string, Partial<Record<"capacity" | "price", string>>>;
  /** Only the changed fields (FLT-05); `{}` when nothing changed. Absent while there are errors. */
  patch?: UpdateFlightInput;
};

/** Validates an edit of a saved flight and returns the PATCH body of what changed (FLT-05, GEN-06). */
export function validateFlightEdit(
  flight: AirlineFlight,
  draft: FlightEditDraft,
  options: { nowMs?: number } = {},
): FlightEditResult {
  const schedule = {
    originAirportId: draft.originAirport?.iataCode ?? "",
    destinationAirportId: draft.destinationAirport?.iataCode ?? "",
    departureLocal: draft.departureLocal.trim(),
    arrivalLocal: draft.arrivalLocal.trim(),
  };
  const changed = (Object.keys(schedule) as (keyof typeof schedule)[]).filter(
    (field) => schedule[field] !== flight[field],
  );

  // Unchanged times are not re-checked, so a fare edit is never blocked by them.
  const errors: FlightEditResult["errors"] = {};
  if (changed.length > 0) {
    const all = validateFlightFormDraft(
      {
        flightNumber: flight.flightNumber,
        ...schedule,
        originTimeZone: draft.originAirport?.timeZone,
        destinationTimeZone: draft.destinationAirport?.timeZone,
      },
      options,
    ).errors;
    for (const field of ["originAirportId", "destinationAirportId", "departureLocal", "arrivalLocal"] as const) {
      if (all[field]) errors[field] = all[field];
    }
  }

  const cabinErrors: FlightEditResult["cabinErrors"] = {};
  const cabins: NonNullable<UpdateFlightInput["cabins"]> = [];
  for (const cabin of flight.cabins) {
    const edit = draft.cabins[cabin.id];
    if (!edit) continue;
    const rowErrors: Partial<Record<"capacity" | "price", string>> = {};
    const taken = seatsTaken(cabin);
    const min = Math.max(1, taken);
    const capacity = parseWholeInt(edit.capacity, min, MAX_CABIN_SEATS);
    if (capacity === null) {
      const typed = parseWholeInt(edit.capacity, 1, MAX_CABIN_SEATS);
      rowErrors.capacity =
        typed !== null && typed < taken
          ? `${taken} seats are booked or held, so enter ${taken} or more.`
          : `Enter a whole number from ${min} to ${MAX_CABIN_SEATS}.`;
    }
    const priceMinor = parsePriceToMinor(edit.price);
    if (priceMinor === null) {
      rowErrors.price = "Enter a valid fare greater than 0 (up to 2 decimal places).";
    }
    if (rowErrors.capacity || rowErrors.price) {
      cabinErrors[cabin.id] = rowErrors;
      continue;
    }
    const item = {
      cabinId: cabin.id,
      ...(capacity !== cabin.capacity ? { capacity: capacity! } : {}),
      ...(priceMinor !== cabin.priceMinor ? { priceMinor: priceMinor! } : {}),
    };
    if (Object.keys(item).length > 1) cabins.push(item);
  }

  if (Object.keys(errors).length > 0 || Object.keys(cabinErrors).length > 0) {
    return { errors, cabinErrors };
  }
  const patch: UpdateFlightInput = {};
  for (const field of changed) patch[field] = schedule[field];
  if (cabins.length > 0) patch.cabins = cabins;
  return { errors, cabinErrors, patch };
}
