import { ForbiddenError } from "../../../shared/errors/domain-error.ts";
import {
  normalizeAirlineFlightsQuery,
  type RawFlightsSearchParams,
} from "../domain/flight.rules.ts";
import type { AirlineFlightsPage, ListAirlineFlightsQuery } from "../domain/flight.types.ts";
import type { AirlineFlightsReadPort } from "./flight.port.ts";

export type ListAirlineFlightsResult = AirlineFlightsPage & {
  query: ListAirlineFlightsQuery;
};

/**
 * Loads one page of an airline's flights filtered by status and pagination params (FLT-03, FLT-30).
 */
export function createListAirlineFlightsUseCase(port: AirlineFlightsReadPort) {
  return async function listAirlineFlights(
    airlineId: string | null | undefined,
    rawParams: RawFlightsSearchParams = {},
  ): Promise<ListAirlineFlightsResult> {
    const trimmedId = airlineId?.trim();
    if (!trimmedId) {
      throw new ForbiddenError("Only an assigned airline moderator can view these flights.");
    }

    const query = normalizeAirlineFlightsQuery(rawParams);
    const page = await port.listFlights(trimmedId, query);
    return { ...page, query };
  };
}
