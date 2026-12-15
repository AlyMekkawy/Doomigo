import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ApiError } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import { MyBookings, type BookingsResult } from "./MyBookings";
import { flightRows, hotelRows, MAX_LIMIT, mergeRows, nextUp, PAGE_SIZE, parseView, viewHref, type FlightItem, type HotelItem, type Row, type View } from "./bookings";

export const metadata: Metadata = { title: "My bookings | Doomigo" };

type Page<T> = { items: T[]; page: number; limit: number; total: number };

/** C-12 · Dynamic SSR (docs/RENDERING.md): private to the traveler, so each view loads here per request. */
export default async function BookingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const view = parseView(await searchParams);
  let result: BookingsResult;
  try {
    result = await load(view);
  } catch (err) {
    const e = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong.");
    // Signed out since the page was guarded (proxy.ts): sign in and come back.
    if (e.status === 401) redirect(`/sign-in?next=${encodeURIComponent(viewHref(view))}`);
    result = { error: { status: e.status, code: e.code, message: e.message } };
  }
  if ("rows" in result) {
    const last = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
    if (view.page > last) redirect(viewHref({ ...view, page: last }));
  }
  // shortcut: "now" is Cairo time for every airport, so the card can be a few hours early or late to move on
  // elsewhere; compare departure instants if the list API starts returning them.
  const now = new Date().toLocaleString("sv-SE", { timeZone: "Africa/Cairo" }).replace(" ", "T").slice(0, 16);
  const next = "rows" in result && view.group === "UPCOMING" && view.page === 1 ? nextUp(result.rows, now) : null;
  return <MyBookings view={view} result={result} next={next} />;
}

/** One page of rows. A single kind pages on the server; "all" merges both lists and pages here. */
async function load({ group, type, page }: View): Promise<{ rows: Row[]; total: number }> {
  if (type === "flight") {
    const r = await serverApi<Page<FlightItem>>("/flight-bookings", { query: { group, page, limit: PAGE_SIZE } });
    return { rows: flightRows(r.items, group), total: r.total };
  }
  if (type === "hotel") {
    const r = await serverApi<Page<HotelItem>>("/hotel-bookings", { query: { group, page, limit: PAGE_SIZE } });
    return { rows: hotelRows(r.items, group), total: r.total };
  }
  // Both lists come sorted like mergeRows, so the first page × PAGE_SIZE of each, merged, are exactly
  // the first page × PAGE_SIZE of all of them.
  const upTo = page * PAGE_SIZE;
  const [flights, hotels] = await Promise.all([firstOf<FlightItem>("/flight-bookings", group, upTo), firstOf<HotelItem>("/hotel-bookings", group, upTo)]);
  const all = mergeRows([...flightRows(flights.items, group), ...hotelRows(hotels.items, group)], group);
  return { rows: all.slice((page - 1) * PAGE_SIZE, upTo), total: flights.total + hotels.total };
}

/** The first `n` items of one list in the API's order, fetched MAX_LIMIT at a time (the API's cap). */
async function firstOf<T>(path: string, group: View["group"], n: number): Promise<{ items: T[]; total: number }> {
  const limit = Math.min(n, MAX_LIMIT);
  const items: T[] = [];
  let total = Infinity;
  for (let page = 1; items.length < Math.min(n, total); page++) {
    const r = await serverApi<Page<T>>(path, { query: { group, page, limit } });
    items.push(...r.items);
    total = r.total;
    if (r.items.length < limit) break;
  }
  return { items: items.slice(0, n), total: total === Infinity ? 0 : total };
}
