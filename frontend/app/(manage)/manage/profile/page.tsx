import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import { requireRole } from "@/src/lib/session.server";
import { AirlineProfile } from "./AirlineProfile";
import { HotelProfile } from "./HotelProfile";

export const metadata: Metadata = { title: "Profile | Doomigo" };

/** M-14 · Provider profile (FLT-01, HTL-01, GEN-08): each moderator edits their own airline or hotel. */
export default async function ProviderProfilePage() {
  const user = await requireRole(["AIRLINE_MODERATOR", "HOTEL_MODERATOR"], "/manage/profile");
  if (!user?.provider) {
    return <NoAccess description="Only airline and hotel moderators can edit a profile, for the airline or hotel they manage." homeHref="/manage" />;
  }
  return user.provider.type === "AIRLINE" ? <AirlineProfile airlineId={user.provider.id} /> : <HotelProfile hotelId={user.provider.id} />;
}
