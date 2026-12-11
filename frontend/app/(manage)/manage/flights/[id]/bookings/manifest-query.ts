// M-12 · The flight manifest's URL state and API shapes. Pure: used by the server page and the client view.

import type { FlightStatus } from "@/src/lib/status";

/** GEN-05: lists show 10 per page. */
export const PAGE_SIZE = 10;

/** The statuses GET /flights/:id/bookings can filter on; holds (Pending payment, Expired) never appear. */
export const MANIFEST_STATUSES = ["CONFIRMED", "COMPLETED", "CANCELLED"] as const;
export type ManifestStatus = (typeof MANIFEST_STATUSES)[number];

export type ManifestQuery = { status?: ManifestStatus; page: number };

type CabinClass = "ECONOMY" | "PREMIUM_ECONOMY" | "BUSINESS" | "FIRST";

/** GET /api/flights/:id/bookings (flight-manifest.service.ts AirlineFlightBookingsView), only the fields shown. */
export type ManifestRow = {
  id: string;
  bookingReference: string | null;
  status: ManifestStatus;
  direction: "OUTBOUND" | "RETURN";
  cabin: { id: string; cabinClass: CabinClass };
  passengers: { id: string; fullName: string; passengerType: "ADULT" | "CHILD" | "INFANT"; seat: string | null; ticketNumber: string | null }[];
};

export type Manifest = {
  flight: {
    id: string;
    airlineId: string;
    flightNumber: string;
    originAirportId: string;
    destinationAirportId: string;
    departureLocal: string;
    status: FlightStatus;
  };
  seatsRemaining: { cabinId: string; cabinClass: CabinClass; capacity: number; seatsRemaining: number }[];
  items: ManifestRow[];
  page: number;
  limit: number;
  total: number;
};

export function readManifestQuery(params: Record<string, string | string[] | undefined>): ManifestQuery {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const status = one(params.status).toUpperCase();
  const page = Number.parseInt(one(params.page), 10);
  return {
    status: (MANIFEST_STATUSES as readonly string[]).includes(status) ? (status as ManifestStatus) : undefined,
    page: Number.isFinite(page) && page > 1 ? page : 1,
  };
}

export function manifestHref(flightId: string, { status, page }: ManifestQuery): string {
  const params = new URLSearchParams();
  if (status) params.set("status", status.toLowerCase());
  if (page > 1) params.set("page", String(page));
  const qs = params.toString();
  return `/manage/flights/${flightId}/bookings${qs ? `?${qs}` : ""}`;
}
