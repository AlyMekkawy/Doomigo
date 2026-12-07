import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import { requireRole } from "@/src/lib/session.server";
import { EditRoom } from "./EditRoomForm";

export const metadata: Metadata = { title: "Edit room | Doomigo" };

/** M-16 · Edit, deactivate or delete a room (HTL-04, HTL-05, HTL-06). Hotel moderators only; the layout already keeps guests and travelers out. */
export default async function EditRoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireRole(["HOTEL_MODERATOR"], `/manage/rooms/${encodeURIComponent(id)}`);
  if (!user?.provider) {
    return <NoAccess description="Only hotel moderators can edit rooms, in the hotel they manage." homeHref="/manage" />;
  }
  // A malformed id is a missing room: no request is sent for it.
  return <EditRoom hotelId={user.provider.id} roomId={/^[a-f0-9]{24}$/i.test(id) ? id : null} />;
}
