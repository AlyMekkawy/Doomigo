import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import { NewFlightForm } from "@/src/features/airline-flights/ui/new-flight-form";
import { requireRole } from "@/src/lib/session.server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "New flight | Doomigo",
};

/** M-11 · Create a new flight schedule and cabins (FLT-03, FLT-04, GEN-06). */
export default async function NewFlightPage() {
  const user = await requireRole(["AIRLINE_MODERATOR"], "/manage/flights/new");
  if (!user) {
    return (
      <NoAccess
        description="Only airline moderators can create flights."
        homeHref="/manage"
      />
    );
  }

  if (user.provider?.type !== "AIRLINE" || !user.provider.id) {
    return (
      <NoAccess
        title="No airline assigned"
        description="Your account is not linked to an airline yet. Contact an administrator."
        homeHref="/manage"
      />
    );
  }

  return <NewFlightForm />;
}
