import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import { requireRole } from "@/src/lib/session.server";
import { ReviewStep, type Target } from "./ReviewStep";

export const metadata: Metadata = { title: "Review your booking | Doomigo" };

export default async function ReviewPage({ params }: { params: Promise<{ type: string; bookingId: string }> }) {
  const { type, bookingId } = await params;
  const target: Target | null = (type === "flight" || type === "hotel") && /^[a-f0-9]{24}$/i.test(bookingId) ? { type, bookingId } : null;
  // Only travelers book (moderators and admins get 403 from the API).
  const user = await requireRole(["TRAVELER"], target ? `/book/${target.type}/${target.bookingId}/review` : "/bookings");
  if (!user) {
    return (
      <main id="main">
        <NoAccess title="Booking is for traveler accounts" description="Only travelers can review and pay for bookings." />
      </main>
    );
  }
  // A malformed id still shows the right stepper: /book/hotel/<bad id>/review is a hotel checkout.
  return <ReviewStep target={target} type={type === "hotel" ? "hotel" : "flight"} />;
}
