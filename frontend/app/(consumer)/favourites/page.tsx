import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ApiError } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import { getCountries } from "@/src/lib/reference.server";
import { SavedList, type Filter, type SavedInitial } from "./SavedList";

export const metadata: Metadata = { title: "Saved | Doomigo" };

const API_TYPE = { all: undefined, hotel: "HOTEL", itinerary: "ITINERARY" } as const;

function href(page: number, filter: Filter): string {
  const query = new URLSearchParams();
  if (filter !== "all") query.set("type", filter);
  if (page > 1) query.set("page", String(page));
  const qs = query.toString();
  return qs ? `/favourites?${qs}` : "/favourites";
}

/** C-15 · Dynamic SSR (docs/RENDERING.md): each traveler's own list, loaded here per request. */
export default async function SavedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { page, type } = await searchParams;
  const number = typeof page === "string" && /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1;
  const filter: Filter = type === "hotel" || type === "itinerary" ? type : "all";
  const [initial, countries] = await Promise.all([load(number, filter), getCountries()]);
  if ("data" in initial) {
    // E.g. the last entry on the last page was removed in another tab.
    const last = Math.max(1, Math.ceil(initial.data.total / initial.data.limit));
    if (number > last) redirect(href(last, filter));
  }
  // The cards leave the country line out when the names couldn't load.
  return <SavedList page={number} filter={filter} initial={initial} countries={(countries ?? []).map((c) => [c.code, c.name])} />;
}

async function load(page: number, filter: Filter): Promise<SavedInitial> {
  try {
    return { data: await serverApi("/favourites", { query: { page, type: API_TYPE[filter] } }) };
  } catch (err) {
    const e = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong.");
    // Signed out since the page was guarded (proxy.ts): sign in and come back.
    if (e.status === 401) redirect(`/sign-in?next=${encodeURIComponent(href(page, filter))}`);
    return { error: { status: e.status, code: e.code, message: e.message } };
  }
}
