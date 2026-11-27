import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ApiError } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import type { PublicItinerary } from "@/src/lib/itinerary";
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

/** City ids → names for the itinerary's countries (G-1: /cities is paged, at most 100 a page). */
async function cityNamesFor(countryIds: string[]): Promise<Record<string, string>> {
  const names: Record<string, string> = {};
  await Promise.all(
    countryIds.map(async (countryCode) => {
      for (let page = 1; ; page++) {
        const res = await serverApi<{ items: { id: string; name: string }[]; total: number }>("/cities", { query: { countryCode, page, limit: 100 } });
        for (const c of res.items) names[c.id] = c.name;
        if (page * 100 >= res.total) break;
      }
    }),
  );
  return names;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const itinerary = await loadItinerary((await params).id);
  return {
    title: `${itinerary.title} | Doomigo`,
    description: itinerary.description ?? `A day-by-day itinerary by ${itinerary.author.name} on Doomigo.`,
  };
}

/** C-07 · Public itinerary (ITN-21, GEN-09): loads the data; PublicItineraryView renders it. */
export default async function PublicItineraryPage({ params }: Props) {
  const { id } = await params;
  const [itinerary, viewer, countries] = await Promise.all([
    loadItinerary(id),
    getSession(),
    serverApi<{ code: string; name: string }[]>("/countries"),
  ]);
  const cityNames = await cityNamesFor(itinerary.countryIds);
  return <PublicItineraryView itinerary={itinerary} viewer={viewer} cityNames={cityNames} countries={countries} />;
}
