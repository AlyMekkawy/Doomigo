import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import { requireRole } from "@/src/lib/session.server";
import { ChangeFlight } from "./ChangeFlight";

export const metadata: Metadata = { title: "Change flight | Doomigo" };

export default async function ChangeFlightPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const valid = /^[a-f0-9]{24}$/i.test(id);
  // Only travelers have flight bookings (moderators and admins get 403 from the API).
  const user = await requireRole(["TRAVELER"], valid ? `/bookings/flight/${id}/change` : "/bookings");
  if (!user) {
    return (
      <main id="main">
        <NoAccess title="Changing flights is for traveler accounts" description="Only travelers can change their flight bookings." />
      </main>
    );
  }
  return <ChangeFlight bookingId={valid ? id : null} />;
}
