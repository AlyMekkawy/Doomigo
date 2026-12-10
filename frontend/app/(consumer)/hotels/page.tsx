import type { Metadata } from "next";
import type { City } from "@/src/components/ui";
import { ApiError, fieldErrors } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import { HotelSearch, type Outcome, type SearchPage } from "./HotelSearch";
import { apiQuery, hotelsHref, isSearchable, PAGE_SIZE, parseQuery, type HotelQuery } from "./hotel-query";

export const metadata: Metadata = { title: "Hotels | Doomigo" };

/**
 * C-04 · Hotel search and results (HTL-11, HTL-12, ITN-25). Public. Every input lives in the URL under
 * the API's own names, so Back, shared links and the itinerary planner (W-01) all land on the same search.
 * Dynamic SSR, streamed (docs/RENDERING.md): the search starts here but isn't awaited, so the page
 * renders at once and the results follow.
 */
export default async function HotelsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = parseQuery(await searchParams);
  const results = isSearchable(query) ? searchHotels(query) : Promise.resolve(null);
  const [initialCity, trip] = await Promise.all([query.cityId ? findCity(query.cityId) : null, findTrip(query.tripId)]);
  return <HotelSearch query={query} initialCity={initialCity} trip={trip} results={results} />;
}

/** Never rejects: failures become outcomes the client shows. */
async function searchHotels(query: HotelQuery): Promise<Outcome> {
  const params = apiQuery(query);
  let data: SearchPage;
  try {
    data = await serverApi<SearchPage>("/hotels/search", { query: params });
  } catch (err) {
    if (err instanceof ApiError && err.code === "VALIDATION_FAILED") return { kind: "invalid", details: fieldErrors(err) };
    return { kind: "error", offline: err instanceof ApiError && err.code === "NETWORK_ERROR" };
  }
  if (data.items.length === 0 && data.total > 0) {
    const last = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
    return { kind: "moved", href: hotelsHref({ ...query, page: String(last) }) };
  }
  return { kind: "ready", data };
}

/**
 * The traveler's own trip this search came from (ITN-25), for a "Back to trip" line. Only the owner can
 * read it (ITN-03): a guest, someone else's trip or a bad id simply shows no line.
 */
async function findTrip(tripId: string | undefined): Promise<{ id: string; title: string } | null> {
  if (!tripId || !/^[a-f0-9]{24}$/i.test(tripId)) return null;
  try {
    const { title } = await serverApi<{ title: string }>(`/itineraries/${tripId}`);
    return { id: tripId, title };
  } catch {
    return null;
  }
}

/** The largest page GET /api/cities returns (GEN-05). */
const CITY_PAGE_LIMIT = 100;

/**
 * Cities are seeded reference data (GEN-12), so a found city is remembered by this server process: a
 * filter, sort or page change re-renders this page with the same cityId and shouldn't look it up again.
 * shortcut: in-memory and capped at 500 ids; move to Next's data cache if the reference data ever changes at runtime.
 */
const knownCities = new Map<string, City>();

/**
 * The planner links here with only a cityId. City ids are name slugs ("cairo", "new_york"), but there
 * is no lookup by id, so search GET /api/cities by the id's words (a name substring) and keep the
 * exact id. A full page, so several cities sharing a name all come back; if an id with several words
 * finds nothing (a suffixed id such as "london_on"), its first word is tried too. Nothing found, or
 * the request failed: the search still runs on the id, and the field shows the id (SearchForm).
 */
async function findCity(cityId: string): Promise<City | null> {
  const id = cityId.toLowerCase();
  const known = knownCities.get(id);
  if (known) return known;
  const words = id.split(/[-_\s]+/).filter(Boolean);
  const searches = words.length > 1 ? [words.join(" "), words[0]] : words;
  try {
    for (const q of searches) {
      const { items } = await serverApi<{ items: City[] }>("/cities", { query: { q, limit: CITY_PAGE_LIMIT } });
      const city = items.find((item) => item.id === id);
      if (city) {
        if (knownCities.size < 500) knownCities.set(id, city);
        return city;
      }
    }
  } catch {
    // Fall through: the field shows the id.
  }
  return null;
}
