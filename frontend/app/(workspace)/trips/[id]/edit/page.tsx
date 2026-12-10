import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ApiError } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import { getCityNames } from "@/src/lib/reference.server";
import { Planner, type PlannerInitial } from "./Planner";
import type { Trip } from "./planner-model";

export const metadata: Metadata = { title: "Itinerary planner | Doomigo" };

// W-01 · Dynamic SSR + Client Components (docs/RENDERING.md): the owner's trip loads here, per request,
// so the planner opens filled in and someone else's trip (403) or an unknown one (404) shows at once.
export default async function PlannerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  return (
    <Planner
      key={id}
      id={id}
      initialCurrency={
        typeof query.currency === "string" && /^[A-Z]{3}$/.test(query.currency) ? query.currency : ""
      }
      initial={await load(id)}
    />
  );
}

async function load(id: string): Promise<PlannerInitial> {
  let trip: Trip;
  try {
    trip = await serverApi<Trip>(`/itineraries/${encodeURIComponent(id)}`);
  } catch (err) {
    // The (workspace) layout already requires a session; this is one that ended since.
    if (err instanceof ApiError && err.status === 401) redirect(`/sign-in?next=${encodeURIComponent(`/trips/${id}/edit`)}`);
    const e = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN", "Something went wrong. Try again.");
    return { error: { status: e.status, code: e.code, message: e.message } };
  }
  // City names are cached reference data; if they fail, the planner looks them up itself (cities: null).
  return { trip, cities: await getCityNames(trip.countryIds).catch(() => null) };
}
