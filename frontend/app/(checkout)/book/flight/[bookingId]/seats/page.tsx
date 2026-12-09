import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import { requireRole } from "@/src/lib/session.server";
import { SeatStep } from "./SeatStep";

export const metadata: Metadata = { title: "Choose seats | Doomigo" };

/** T-02 · Choose seats (FLT-28): after the hold (T-01), before review (T-03). */
export default async function SeatsPage({ params }: { params: Promise<{ bookingId: string }> }) {
  const { bookingId } = await params;
  const valid = /^[a-f0-9]{24}$/i.test(bookingId);
  // Only travelers have flight bookings (moderators and admins get 403 from the API).
  const user = await requireRole(["TRAVELER"], valid ? `/book/flight/${bookingId}/seats` : "/bookings");
  if (!user) {
    return (
      <main id="main">
        <NoAccess title="Booking is for traveler accounts" description="Only travelers can choose seats." />
      </main>
    );
  }
  return <SeatStep bookingId={valid ? bookingId : null} />;
}
