import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import { requireRole } from "@/src/lib/session.server";
import { NewRoomForm } from "./NewRoomForm";

export const metadata: Metadata = { title: "New room | Doomigo" };

/** M-16 · New room (HTL-03, HTL-04). Hotel moderators only; the layout already keeps guests and travelers out. */
export default async function NewRoomPage() {
  const user = await requireRole(["HOTEL_MODERATOR"], "/manage/rooms/new");
  if (!user?.provider) {
    return <NoAccess description="Only hotel moderators can add rooms, to the hotel they manage." homeHref="/manage" />;
  }
  return <NewRoomForm hotelId={user.provider.id} />;
}
