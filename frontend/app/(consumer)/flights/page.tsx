import type { Metadata } from "next";
import { ApiError } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import { FlightSearch, type SearchOutcome } from "./FlightSearch";
import { apiQuery, isRunnable, parseSearch, type Paged, type Search } from "./search";

export const metadata: Metadata = { title: "Flights | Doomigo" };

/**
 * Public page (FLT-11): guests can search; only booking asks them to sign in. All state is in the URL.
 * Dynamic SSR, streamed (docs/RENDERING.md): the search starts here but isn't awaited, so the form
 * renders at once and the results follow.
 */
export default async function FlightsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const search = parseSearch(await searchParams);
  return <FlightSearch search={search} results={isRunnable(search) ? searchFlights(search) : null} />;
}

/** Never rejects: a failure becomes plain error data for the client to show. */
async function searchFlights(search: Search): Promise<SearchOutcome> {
  const leg = (which: "out" | "back") => serverApi<Paged>("/flights/search", { query: apiQuery(search, which) });
  try {
    // Each round-trip list is its own one-way search, so each pages on its own.
    if (search.ret) {
      const [outbound, back] = await Promise.all([leg("out"), leg("back")]);
      return { data: { outbound, return: back } };
    }
    return { data: await leg("out") };
  } catch (err) {
    const e = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong.");
    return { error: { status: e.status, code: e.code, message: e.message } };
  }
}
