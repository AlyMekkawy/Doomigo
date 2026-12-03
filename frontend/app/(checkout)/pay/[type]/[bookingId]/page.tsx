import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import { requireRole } from "@/src/lib/session.server";
import { parseTarget } from "./target";
import { PayStep } from "./PayStep";

export const metadata: Metadata = { title: "Payment | Doomigo" };

export default async function PayPage({ params }: { params: Promise<{ type: string; bookingId: string }> }) {
  const target = parseTarget(await params);
  // Only travelers pay (moderators and admins get 403 from the API).
  const user = await requireRole(["TRAVELER"], target ? `/pay/${target.type}/${target.bookingId}` : "/bookings");
  if (!user) {
    return (
      <main id="main">
        <NoAccess title="Payment is for traveler accounts" description="Only travelers can pay for bookings." />
      </main>
    );
  }
  return <PayStep target={target} />;
}
