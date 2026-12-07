import type { Metadata } from "next";
import { FlightSearch } from "./FlightSearch";
import { parseSearch } from "./search";

export const metadata: Metadata = { title: "Flights | Doomigo" };

/** Public page (FLT-11): guests can search; only booking asks them to sign in. All state is in the URL. */
export default async function FlightsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <FlightSearch search={parseSearch(await searchParams)} />;
}
