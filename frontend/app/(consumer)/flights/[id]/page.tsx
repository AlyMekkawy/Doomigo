import type { Metadata } from "next";
import { FlightDetails } from "./FlightDetails";
import { parseTravelers } from "./flight";

export const metadata: Metadata = { title: "Flight details | Doomigo" };

type Query = Record<string, string | string[] | undefined>;

/** Public page (FLT-17): guests can read it; only booking asks them to sign in. */
export default async function FlightPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Query> }) {
  const { id } = await params;
  return <FlightDetails flightId={/^[a-f0-9]{24}$/i.test(id) ? id : null} travelers={parseTravelers(await searchParams)} />;
}
