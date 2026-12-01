import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { NoAccess } from "@/src/components/layouts";
import { createListAirlineFlightsUseCase } from "@/src/features/airline-flights/application/list-airline-flights.use-case";
import { createSearchAirlineFlightsByNumberUseCase } from "@/src/features/airline-flights/application/search-airline-flights-by-number.use-case";
import { extractFlightSearchParam } from "@/src/features/airline-flights/domain/flight.rules";
import { createAirlineFlightsHttpGateway } from "@/src/features/airline-flights/infrastructure/flight.http-gateway";
import {
  AirlineFlightsView,
  type InitialFlightSearch,
} from "@/src/features/airline-flights/ui/airline-flights-view";
import { serverApi } from "@/src/lib/api.server";
import { requireRole } from "@/src/lib/session.server";
import { ForbiddenError, UnauthorizedError } from "@/src/shared/errors/domain-error";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Flights | Doomigo",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** M-10 · Airline flights list and flight-number search (FLT-03, FLT-30, GEN-05, GEN-06). */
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
  const gateway = createAirlineFlightsHttpGateway(serverApi);
  const listAirlineFlights = createListAirlineFlightsUseCase(gateway);
  const searchFlightsByNumber = createSearchAirlineFlightsByNumberUseCase(gateway);

  const requestedQuery = extractFlightSearchParam(rawParams);
  let result: Awaited<ReturnType<typeof listAirlineFlights>>;
  let initialSearch: InitialFlightSearch | null = null;

  try {
    result = await listAirlineFlights(user.provider.id, rawParams);
    if (requestedQuery) {
      const matched = await searchFlightsByNumber(
        user.provider.id,
        requestedQuery,
        result.query.status,
      );
      initialSearch = { query: matched.query, items: matched.items };
    }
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
      initialSearch={initialSearch}
    />
  );
}
