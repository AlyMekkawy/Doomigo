import type {
  AirlineFlight,
  CabinClass,
  CabinInventory,
  FlightStatus,
  ListAirlineFlightsQuery,
} from "./flight.types.ts";

export const DEFAULT_FLIGHTS_PAGE = 1;
export const DEFAULT_FLIGHTS_LIMIT = 10;
export const MAX_FLIGHTS_LIMIT = 100;

export const FLIGHT_STATUSES: readonly FlightStatus[] = ["SCHEDULED", "DEPARTED", "CANCELLED"];

export const CABIN_CLASS_ORDER: readonly CabinClass[] = [
  "ECONOMY",
  "PREMIUM_ECONOMY",
  "BUSINESS",
  "FIRST",
];

export const CABIN_CLASS_LABELS: Record<CabinClass, string> = {
  ECONOMY: "Economy",
  PREMIUM_ECONOMY: "Premium Economy",
  BUSINESS: "Business",
  FIRST: "First",
};

export const CABIN_CLASS_SHORT_LABELS: Record<CabinClass, string> = {
  ECONOMY: "Econ",
  PREMIUM_ECONOMY: "Prem",
  BUSINESS: "Bus",
  FIRST: "First",
};

export type CabinSeatSummary = {
  cabinClass: CabinClass;
  label: string;
  shortLabel: string;
  seatsAvailable: number;
  capacity: number;
};

export type FlightSeatTotals = {
  totalAvailable: number;
  totalCapacity: number;
  byCabin: CabinSeatSummary[];
};

export type RawFlightsSearchParams = {
  status?: string | string[];
  page?: string | string[] | number;
  limit?: string | string[] | number;
  q?: string | string[];
};

function firstParam(value: string | string[] | number | undefined): string | undefined {
  if (typeof value === "number") return String(value);
  return Array.isArray(value) ? value[0] : value;
}

function parsePositiveInt(raw: string | undefined, fallback: number, max?: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return max !== undefined && parsed > max ? max : parsed;
}

/** The URL value for the "All" tab: no status filter. Scheduled is the default view (what leaves next). */
export const ALL_STATUSES_PARAM = "ALL";
export const DEFAULT_FLIGHT_STATUS: FlightStatus = "SCHEDULED";

/** Normalizes URL query parameters into a valid paginated airline-flights query (GEN-05). */
export function normalizeAirlineFlightsQuery(raw: RawFlightsSearchParams): ListAirlineFlightsQuery {
  const rawStatus = firstParam(raw.status)?.trim().toUpperCase();
  const status =
    rawStatus === ALL_STATUSES_PARAM
      ? undefined
      : FLIGHT_STATUSES.includes(rawStatus as FlightStatus)
        ? (rawStatus as FlightStatus)
        : DEFAULT_FLIGHT_STATUS;

  return {
    status,
    page: parsePositiveInt(firstParam(raw.page), DEFAULT_FLIGHTS_PAGE),
    limit: parsePositiveInt(firstParam(raw.limit), DEFAULT_FLIGHTS_LIMIT, MAX_FLIGHTS_LIMIT),
  };
}

/** Normalizes a flight-number search query (e.g. " dg302 " -> "DG302"). */
export function normalizeFlightNumberQuery(raw: string): string {
  return raw.trim().toUpperCase();
}

/** Extracts a non-empty flight-number search query from URL search params. */
export function extractFlightSearchParam(raw: RawFlightsSearchParams): string | undefined {
  const value = firstParam(raw.q);
  if (!value) return undefined;
  const normalized = normalizeFlightNumberQuery(value);
  return normalized || undefined;
}

/** Matches flights whose flightNumber contains the normalized query (case-insensitive). */
export function matchesFlightNumber(
  flight: Pick<AirlineFlight, "flightNumber">,
  rawQuery: string,
): boolean {
  const normalized = normalizeFlightNumberQuery(rawQuery);
  if (!normalized) return true;
  return flight.flightNumber.toUpperCase().includes(normalized);
}

/** Summarizes seats remaining per cabin in canonical cabin order (M-10). */
export function summarizeCabinSeats(cabins: readonly CabinInventory[]): FlightSeatTotals {
  const rank = new Map(CABIN_CLASS_ORDER.map((c, idx) => [c, idx]));
  const sorted = [...cabins].sort(
    (a, b) => (rank.get(a.cabinClass) ?? 99) - (rank.get(b.cabinClass) ?? 99),
  );

  let totalAvailable = 0;
  let totalCapacity = 0;
  const byCabin: CabinSeatSummary[] = sorted.map((cabin) => {
    totalAvailable += cabin.seatsAvailable;
    totalCapacity += cabin.capacity;
    return {
      cabinClass: cabin.cabinClass,
      label: CABIN_CLASS_LABELS[cabin.cabinClass],
      shortLabel: CABIN_CLASS_SHORT_LABELS[cabin.cabinClass],
      seatsAvailable: cabin.seatsAvailable,
      capacity: cabin.capacity,
    };
  });

  return { totalAvailable, totalCapacity, byCabin };
}

/** Formats origin -> destination airport IATA codes cleanly. */
export function formatFlightRoute(
  flight: Pick<AirlineFlight, "originAirportId" | "destinationAirportId">,
): string {
  return `${flight.originAirportId} → ${flight.destinationAirportId}`;
}

/** Formats the airport-local clock offset badge, e.g. "Africa/Cairo (UTC+02:00)". */
export function formatAirportTimeLabel(timeZone: string, utcOffset: string): string {
  return `${timeZone} (UTC${utcOffset})`;
}

/** Only Scheduled flights can be edited or cancelled (FLT-30). */
export function isFlightEditable(status: FlightStatus): boolean {
  return status === "SCHEDULED";
}
