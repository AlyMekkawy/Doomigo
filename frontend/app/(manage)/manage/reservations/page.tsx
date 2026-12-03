import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import { requireRole } from "@/src/lib/session.server";
import { Reservations } from "./Reservations";
import { readReservationsQuery, reservationsHref } from "./reservations-query";

export const metadata: Metadata = { title: "Reservations | Doomigo" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** M-17 · Reservations of the moderator's hotel (HTL-22). Hotel moderators only; the layout already keeps guests and travelers out. */
export default async function ReservationsPage({ searchParams }: { searchParams: SearchParams }) {
  const query = readReservationsQuery(await searchParams);
  const user = await requireRole(["HOTEL_MODERATOR"], reservationsHref(query));
  if (!user?.provider) {
    return <NoAccess description="Only hotel moderators can see reservations, for the hotel they manage." homeHref="/manage" />;
  }
  return <Reservations hotelId={user.provider.id} query={query} />;
}
