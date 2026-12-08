import type { Metadata } from "next";
import { MyBookings } from "./MyBookings";
import { parseView } from "./bookings";

export const metadata: Metadata = { title: "My bookings | Doomigo" };

export default async function BookingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <MyBookings view={parseView(await searchParams)} />;
}
