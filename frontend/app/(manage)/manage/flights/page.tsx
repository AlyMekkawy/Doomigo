import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { NoAccess } from "@/src/components/layouts";
import { createListAirlineFlightsUseCase } from "@/src/features/airline-flights/application/list-airline-flights.use-case";
import { createAirlineFlightsHttpGateway } from "@/src/features/airline-flights/infrastructure/flight.http-gateway";
import { AirlineFlightsView } from "@/src/features/airline-flights/ui/airline-flights-view";
import { serverApi } from "@/src/lib/api.server";
import { requireRole } from "@/src/lib/session.server";
import { ForbiddenError, UnauthorizedError } from "@/src/shared/errors/domain-error";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Flights | Doomigo",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** M-10 · Airline flights list (FLT-03, FLT-30, GEN-05, GEN-06). */
export default async function ManageFlightsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const user = await requireRole(["AIRLINE_MODERATOR"], "/manage/flights");
  if (!user) {
    return (
      <NoAccess
        description="Only airline moderators can view and manage airline flights."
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

  const rawParams = await searchParams;
  const listAirlineFlights = createListAirlineFlightsUseCase(
    createAirlineFlightsHttpGateway(serverApi),
  );

  let result: Awaited<ReturnType<typeof listAirlineFlights>>;
  try {
    result = await listAirlineFlights(user.provider.id, rawParams);
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      redirect("/sign-in?reason=expired&next=%2Fmanage%2Fflights");
    }
    if (err instanceof ForbiddenError) {
      return (
        <NoAccess
          title="You don't have access to these flights"
          description={err.message}
          homeHref="/manage"
        />
      );
    }
    throw err;
  }

  return (
    <AirlineFlightsView
      airlineId={user.provider.id}
      initialData={result}
      initialQuery={result.query}
    />
  );
}
