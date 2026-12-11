import type { Metadata } from "next";
import { MyTrips } from "./MyTrips";

export const metadata: Metadata = { title: "My itineraries | Doomigo" };

/**
 * C-11 · My itineraries (ITN-01, ITN-03). Signed-in only: proxy.ts sends guests to sign in and back.
 * The page number lives in the URL (?page=2) so Back and shared links keep the same page.
 */
export default async function TripsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { page } = await searchParams;
  const n = typeof page === "string" && /^\d+$/.test(page) ? Number(page) : 1;
  // A huge number would reach the API as "1e+21" and fail on every retry; 1 is a safe fallback.
  return <MyTrips page={Number.isSafeInteger(n) && n >= 1 ? n : 1} />;
}
