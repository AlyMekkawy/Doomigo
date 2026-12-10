import type { Metadata } from "next";
import { serverApi } from "@/src/lib/api.server";
import { NoAccess } from "@/src/components/layouts";
import { requireRole } from "@/src/lib/session.server";
import { todayIn } from "../reservations/reservations-query";
import { RoomCalendar } from "./RoomCalendar";
import { readRoomsQuery, roomsHref } from "./room-calendar";

export const metadata: Metadata = { title: "Rooms & availability | Doomigo" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** M-15 · Rooms and availability (HTL-04, HTL-06, HTL-08). Hotel moderators only; the layout already keeps guests and travelers out. */
export default async function RoomsPage({ searchParams }: { searchParams: SearchParams }) {
  const query = readRoomsQuery(await searchParams);
  const user = await requireRole(["HOTEL_MODERATOR"], roomsHref(query));
  if (!user?.provider) {
    return <NoAccess description="Only hotel moderators can manage rooms, in the hotel they manage." homeHref="/manage" />;
  }
  // Nights are the hotel's local dates, so "today" is the hotel's; the viewer's if the hotel doesn't load.
  const hotel = await serverApi<{ timeZone?: string }>(`/hotels/${user.provider.id}`).catch(() => null);
  return <RoomCalendar hotelId={user.provider.id} query={query} today={todayIn(hotel?.timeZone)} />;
}
