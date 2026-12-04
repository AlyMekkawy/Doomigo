import { ForbiddenError } from "../../../shared/errors/domain-error.ts";
import {
  MAX_FLIGHTS_LIMIT,
  matchesFlightNumber,
  normalizeFlightNumberQuery,
} from "../domain/flight.rules.ts";
import type { AirlineFlight, FlightStatus } from "../domain/flight.types.ts";
import type { AirlineFlightsReadPort } from "./flight.port.ts";

const MAX_SCAN_PAGES = 10;

export type SearchFlightsByNumberResult = {
  items: AirlineFlight[];
  query: string;
  /** True when the airline has more flights than were scanned: older flights were not searched. */
  truncated: boolean;
};

/**
 * Searches an airline's flights by flight number (e.g. DG302) across paginated results
 * using AirlineFlightsReadPort without requiring a separate backend search parameter.
 * shortcut: scans the newest MAX_SCAN_PAGES × 100 flights in the browser; ask for a backend `q`
 * filter on GET /airlines/:id/flights if airlines grow past that.
 */
export function createSearchAirlineFlightsByNumberUseCase(port: AirlineFlightsReadPort) {
  return async function searchFlightsByNumber(
    airlineId: string | null | undefined,
    rawQuery: string,
    status?: FlightStatus,
  ): Promise<SearchFlightsByNumberResult> {
    const trimmedId = airlineId?.trim();
    if (!trimmedId) {
      throw new ForbiddenError("Only an assigned airline moderator can search flights.");
    }

    const query = normalizeFlightNumberQuery(rawQuery);
    if (!query) {
      return { items: [], query: "", truncated: false };
    }

    const collected: AirlineFlight[] = [];
    let total = 0;
    for (let page = 1; page <= MAX_SCAN_PAGES; page += 1) {
      const res = await port.listFlights(trimmedId, {
        status,
        page,
        limit: MAX_FLIGHTS_LIMIT,
      });
      collected.push(...res.items);
      total = res.total;
      if (collected.length >= res.total || res.items.length < MAX_FLIGHTS_LIMIT) {
        break;
      }
    }

    return {
      items: collected.filter((flight) => matchesFlightNumber(flight, query)),
      query,
      truncated: collected.length < total,
    };
  };
}
