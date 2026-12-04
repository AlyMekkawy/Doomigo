import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import { requireRole } from "@/src/lib/session.server";
import { parseSelection, selectionQuery } from "./booking";
import { PassengerStep } from "./PassengerStep";

export const metadata: Metadata = { title: "Passengers and bags | Doomigo" };

export default async function PassengersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const selection = parseSelection(await searchParams);
  const here = selection ? `/book/flight/passengers?${selectionQuery(selection)}` : "/book/flight/passengers";
  // Only travelers book (moderators and admins get 403 from the API).
  const user = await requireRole(["TRAVELER"], here);
  if (!user) {
    return (
      <main id="main">
        <NoAccess title="Booking is for traveler accounts" description="Only travelers can book flights." />
      </main>
    );
  }
  return <PassengerStep selection={selection} userId={user.id} />;
}
