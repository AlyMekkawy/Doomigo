import type { Metadata } from "next";
import type { City } from "@/src/components/ui";
import { serverApi } from "@/src/lib/api.server";
import { HotelSearch } from "./HotelSearch";
import { parseQuery } from "./hotel-query";

export const metadata: Metadata = { title: "Hotels | Doomigo" };

/**
 * C-04 · Hotel search and results (HTL-11, HTL-12, ITN-25). Public. Every input lives in the URL under
 * the API's own names, so Back, shared links and the itinerary planner (W-01) all land on the same search.
 */
export default async function HotelsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = parseQuery(await searchParams);
  const initialCity = query.cityId ? await findCity(query.cityId) : null;
  return <HotelSearch query={query} initialCity={initialCity} />;
}

/** The largest page GET /api/cities returns (GEN-05). */
const CITY_PAGE_LIMIT = 100;

/**
 * The planner links here with only a cityId. City ids are name slugs ("cairo", "new_york"), but there
 * is no lookup by id, so search GET /api/cities by the id's words (a name substring) and keep the
 * exact id. A full page, so several cities sharing a name all come back; if an id with several words
 * finds nothing (a suffixed id such as "london_on"), its first word is tried too. Nothing found, or
 * the request failed: the search still runs on the id, and the field shows the id (SearchForm).
 */
async function findCity(cityId: string): Promise<City | null> {
  const id = cityId.toLowerCase();
  const words = id.split(/[-_\s]+/).filter(Boolean);
  const searches = words.length > 1 ? [words.join(" "), words[0]] : words;
  try {
    for (const q of searches) {
      const { items } = await serverApi<{ items: City[] }>("/cities", { query: { q, limit: CITY_PAGE_LIMIT } });
      const city = items.find((item) => item.id === id);
      if (city) return city;
    }
  } catch {
    // Fall through: the field shows the id.
  }
  return null;
}
