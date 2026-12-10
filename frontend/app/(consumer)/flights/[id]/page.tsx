import type { Metadata } from "next";
import { ApiError } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import { FlightDetails, type FlightInitial } from "./FlightDetails";
import { parseTravelers, type BaggagePolicy, type Flight } from "./flight";

export const metadata: Metadata = { title: "Flight details | Doomigo" };

type Query = Record<string, string | string[] | undefined>;

/** Public page (FLT-17): guests can read it; only booking asks them to sign in. Dynamic SSR (docs/RENDERING.md). */
export default async function FlightPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Query> }) {
  const { id } = await params;
  const flightId = /^[a-f0-9]{24}$/i.test(id) ? id : null;
  return <FlightDetails flightId={flightId} travelers={parseTravelers(await searchParams)} initial={flightId ? await load(flightId) : null} />;
}

async function load(id: string): Promise<FlightInitial> {
  let flight: Flight;
  try {
    flight = await serverApi<Flight>(`/flights/${id}`);
  } catch (err) {
    const e = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong.");
    return { error: { status: e.status, code: e.code, message: e.message } };
  }
  // Not cached: an airline's edit shows at once. An empty body means it sells no extra bags; a failure
  // (null) just leaves the baggage fee line out.
  const baggage = await serverApi<BaggagePolicy>(`/airlines/${flight.airline.id}/baggage-policy`).catch(() => null);
  return { flight, baggage };
}
