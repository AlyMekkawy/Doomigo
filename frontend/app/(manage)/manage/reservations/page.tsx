import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { serverApi } from "@/src/lib/api.server";
import { NoAccess } from "@/src/components/layouts";
import { requireRole } from "@/src/lib/session.server";
import { Reservations } from "./Reservations";
import { readReservationsQuery, reservationsHref, todayIn } from "./reservations-query";

export const metadata: Metadata = { title: "Reservations | Doomigo" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** M-17 · Reservations of the moderator's hotel (HTL-22). Hotel moderators only; the layout already keeps guests and travelers out. */
export default async function ReservationsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const bare = Object.keys(params).length === 0;
  const query = readReservationsQuery(params);
  const user = await requireRole(["HOTEL_MODERATOR"], bare ? "/manage/reservations" : reservationsHref(query));
  if (!user?.provider) {
    return <NoAccess description="Only hotel moderators can see reservations, for the hotel they manage." homeHref="/manage" />;
  }
  // The API sorts by check-in, oldest first, so the plain link opens on stays from today (the
  // hotel's today) as a normal, removable filter. If the hotel doesn't load, show everything.
  if (bare) {
    const hotel = await serverApi<{ timeZone: string }>(`/hotels/${user.provider.id}`).catch(() => null);
    if (hotel) redirect(reservationsHref({ from: todayIn(hotel.timeZone), page: 1 }));
  }
  return <Reservations hotelId={user.provider.id} query={query} />;
}
