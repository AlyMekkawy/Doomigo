import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import { requireRole } from "@/src/lib/session.server";
import { AirlinePolicies } from "./AirlinePolicies";
import { HotelPolicies } from "./HotelPolicies";

export const metadata: Metadata = { title: "Policies | Doomigo" };

/** M-13 · Policies (FLT-08, FLT-09, HTL-09, HTL-10): each moderator edits their own airline's or hotel's. */
export default async function PoliciesPage() {
  const user = await requireRole(["AIRLINE_MODERATOR", "HOTEL_MODERATOR"], "/manage/policies");
  if (!user?.provider) {
    return <NoAccess description="Only airline and hotel moderators can set policies, for the airline or hotel they manage." homeHref="/manage" />;
  }
  return user.provider.type === "AIRLINE" ? <AirlinePolicies airlineId={user.provider.id} /> : <HotelPolicies hotelId={user.provider.id} />;
}
