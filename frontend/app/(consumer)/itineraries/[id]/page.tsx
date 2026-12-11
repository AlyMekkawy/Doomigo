import type { Metadata } from "next";
import type { ConvertedBudget } from "@/src/lib/itinerary";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ApiError } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import type { PublicItinerary } from "@/src/lib/itinerary";
import { getCityNames, getCountries } from "@/src/lib/reference.server";
import { getSession } from "@/src/lib/session.server";
import { PublicItineraryView } from "./PublicItineraryView";

type Props = { params: Promise<{ id: string }> };

// Shared by generateMetadata and the page, so the itinerary is fetched once per request.
const loadItinerary = cache(async (id: string) => {
  try {
    return await serverApi<PublicItinerary>(`/itineraries/public/${encodeURIComponent(id)}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound(); // private, hidden or unknown (ITN-21, GEN-10)
    throw err;
  }
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const itinerary = await loadItinerary((await params).id);
  return {
    title: `${itinerary.title} | Doomigo`,
    description: itinerary.description ?? `A day-by-day itinerary by ${itinerary.author.name} on Doomigo.`,
  };
}

/**
 * C-07 · Public itinerary (ITN-21, GEN-09): loads the data; PublicItineraryView renders it.
 * Dynamic SSR, not ISR (docs/RENDERING.md): the backend checks visibility on every request, so a trip
 * made private or hidden disappears at once. Only the reference data (countries, city names) is cached.
 */
export default async function PublicItineraryPage({ params }: Props) {
  const { id } = await params;
  const [itinerary, viewer, countries] = await Promise.all([
    loadItinerary(id),
    getSession(),
    getCountries(),
  ]);
  const [cityNames, converted] = await Promise.all([
    getCityNames(itinerary.countryIds),
    // ITN-18: totals in the viewer's preferred currency; without rates the page lists each currency.
    serverApi<ConvertedBudget>(`/itineraries/public/${encodeURIComponent(id)}/budget-summary`).catch(() => null),
  ]);
  return <PublicItineraryView converted={converted} itinerary={itinerary} viewer={viewer} cityNames={cityNames} countries={countries ?? []} />;
}
