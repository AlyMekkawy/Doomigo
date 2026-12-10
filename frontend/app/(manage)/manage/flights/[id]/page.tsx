import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { NoAccess } from "@/src/components/layouts";
import { createFlightEditHttpGateway } from "@/src/features/airline-flights/infrastructure/flight.http-gateway";
import { EditFlightForm } from "@/src/features/airline-flights/ui/edit-flight-form";
import { serverApi } from "@/src/lib/api.server";
import { requireRole } from "@/src/lib/session.server";
import { NotFoundError, UnauthorizedError } from "@/src/shared/errors/domain-error";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Edit flight | Doomigo",
};

/** M-11 · Edit or cancel a flight (FLT-04, FLT-05, FLT-06, FLT-30, GEN-06). */
export default async function EditFlightPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const here = `/manage/flights/${encodeURIComponent(id)}`;
  const user = await requireRole(["AIRLINE_MODERATOR"], here);
  if (!user) {
    return <NoAccess description="Only airline moderators can edit flights." homeHref="/manage" />;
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

  // A malformed id is a missing flight: no request is sent for it.
  if (!/^[a-f0-9]{24}$/i.test(id)) notFound();

  let flight;
  try {
    flight = await createFlightEditHttpGateway(serverApi).getFlight(id);
  } catch (err) {
    if (err instanceof NotFoundError) notFound();
    if (err instanceof UnauthorizedError) redirect(`/sign-in?reason=expired&next=${encodeURIComponent(here)}`);
    throw err;
  }

  // GET /flights/:id is public, so another airline's flight loads too; only its own airline edits it.
  if (flight.airlineId !== user.provider.id) {
    return (
      <NoAccess
        title="This flight belongs to another airline"
        description="You can only edit your own airline's flights."
        homeHref="/manage"
      />
    );
  }

  return <EditFlightForm flight={flight} />;
}
