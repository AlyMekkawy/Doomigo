import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import { requireRole } from "@/src/lib/session.server";
import { isObjectId, parseTarget } from "../target";
import { DoneStep } from "./DoneStep";

// Neutral until the outcome is known; the outcome's heading then names the tab (useStateHeading).
export const metadata: Metadata = { title: "Payment status | Doomigo" };

export default async function DonePage({
  params,
  searchParams,
}: {
  params: Promise<{ type: string; bookingId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const target = parseTarget(await params);
  const { payment } = await searchParams;
  const paymentId = typeof payment === "string" && isObjectId(payment) ? payment : null;
  const here = target ? `/pay/${target.type}/${target.bookingId}/done${paymentId ? `?payment=${paymentId}` : ""}` : "/bookings";
  const user = await requireRole(["TRAVELER"], here);
  if (!user) {
    return (
      <main id="main">
        <NoAccess title="Payment is for traveler accounts" description="Only travelers can pay for bookings." />
      </main>
    );
  }
  return <DoneStep target={target} paymentId={paymentId} />;
}
