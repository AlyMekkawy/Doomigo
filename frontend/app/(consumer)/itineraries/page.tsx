import type { Metadata } from "next";
import { redirect } from "next/navigation";
import type { City } from "@/src/components/ui";
import { ApiError, fieldErrors } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import { getCountries } from "@/src/lib/reference.server";
import { ItinerarySearch, type Country, type Outcome, type SearchPage } from "./ItinerarySearch";
import { apiQuery, itinerariesHref, PAGE_SIZE, parseQuery, queryString, rawQueryString, type ItineraryQuery, type RawParams } from "./itinerary-query";

export const metadata: Metadata = { title: "Itineraries | Doomigo" };

/**
 * C-06 · Public itineraries (ITN-21). Public: guests and signed-in users alike (proxy.ts doesn't guard
 * it). The URL holds the whole search under the API's own names, so Back, Forward, reload and shared
 * links land on the same results. Dynamic SSR (docs/RENDERING.md): the URL is normalized and the
 * search runs here, on every request.
 */
export default async function ItinerariesPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const raw = await searchParams;
  const parsed = parseQuery(raw);
  const [countries, lookup] = await Promise.all([getCountries(), parsed.cityId ? findCity(parsed.cityId) : null]);
  const { query, city } = checkPlaces(parsed, countries, lookup);
  // The URL had values the page dropped or corrected: go to the search that actually runs.
  if (rawQueryString(raw) !== queryString(query)) redirect(itinerariesHref(query));
  const outcome = await search(query);
  return <ItinerarySearch query={query} countries={countries} city={city} outcome={outcome} />;
}

async function search(query: ItineraryQuery): Promise<Outcome> {
  let data: SearchPage;
  try {
    data = await serverApi<SearchPage>("/itineraries/public/search", { query: apiQuery(query) });
  } catch (err) {
    if (err instanceof ApiError && err.code === "VALIDATION_FAILED") return { kind: "invalid", details: fieldErrors(err) };
    return { kind: "error", offline: err instanceof ApiError && err.code === "NETWORK_ERROR" };
  }
  // An empty page with results elsewhere (an old link, or itineraries made private since): past the
  // end goes to the last page, otherwise to page 1. Page 1 never redirects, so this can't loop.
  if (data.items.length === 0 && data.total > 0 && query.page > 1) {
    const last = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
    redirect(itinerariesHref({ ...query, page: query.page > last ? last : 1 }));
  }
  return { kind: "ready", data };
}

/**
 * found: the city · missing: the name search has no city with this id · failed: the lookup didn't finish.
 * missing doesn't prove the id is wrong: a valid id can lack its city's name ("nyc" is "New York").
 */
type CityLookup = { found: City } | { missing: true } | { failed: true };

/** The largest page GET /api/cities returns (GEN-05). */
const CITY_PAGE_LIMIT = 100;

/**
 * The same lookup as C-04 (feat/C-04-hotel-search, app/(consumer)/hotels/page.tsx). City ids are name
 * slugs ("cairo", "new_york"), but there is no lookup by id, so search GET /api/cities by the id's
 * words (a name substring) and keep the exact id. A full page, so several cities sharing a name all
 * come back; if an id with several words finds nothing (a suffixed id such as "london_on"), its first
 * word is tried too.
 */
async function findCity(cityId: string): Promise<CityLookup> {
  const id = cityId.toLowerCase();
  const words = id.split(/[-_\s]+/).filter(Boolean);
  const searches = words.length > 1 ? [words.join(" "), words[0]] : words;
  try {
    for (const q of searches) {
      const { items } = await serverApi<{ items: City[] }>("/cities", { query: { q, limit: CITY_PAGE_LIMIT } });
      const city = items.find((item) => item.id === id);
      if (city) return { found: city };
    }
  } catch {
    return { failed: true };
  }
  return { missing: true };
}

/**
 * Drops a country code that isn't in the reference list, and a found city that isn't in the chosen
 * country (the filters never produce either; an edited link can). A city the lookup didn't find is
 * kept: the search still runs on it (an unknown id just matches nothing), and the city field shows the id.
 */
function checkPlaces(parsed: ItineraryQuery, countries: Country[] | null, lookup: CityLookup | null) {
  const countryId = parsed.countryId && (!countries || countries.some((c) => c.code === parsed.countryId)) ? parsed.countryId : undefined;
  let cityId = parsed.cityId;
  let city: City | null = null;
  if (lookup && "found" in lookup) {
    if (countryId && lookup.found.countryCode !== countryId) cityId = undefined;
    else city = lookup.found;
  }
  return { query: { ...parsed, countryId, cityId }, city };
}
