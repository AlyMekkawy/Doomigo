import type { ApiInit } from "../../../lib/api.ts";
import { mapApiErrorToDomain } from "../../../shared/http/map-api-error.ts";
import type { AirlineFlightsReadPort } from "../application/flight.port.ts";
import type { AirlineFlightsPage, ListAirlineFlightsQuery } from "../domain/flight.types.ts";
import { mapPaginatedFlightsDto, type PaginatedFlightsDto } from "./flight.mapper.ts";

export type HttpRequest = <T = void>(path: string, init?: ApiInit) => Promise<T>;

/**
 * HTTP adapter for AirlineFlightsReadPort. Accepts either `serverApi` (SSR) or `api` (browser)
 * so SSR and client calls share one mapper and error-translation path.
 */
export function createAirlineFlightsHttpGateway(request: HttpRequest): AirlineFlightsReadPort {
  return {
    async listFlights(airlineId: string, query: ListAirlineFlightsQuery): Promise<AirlineFlightsPage> {
      try {
        const dto = await request<PaginatedFlightsDto>(
          `/airlines/${encodeURIComponent(airlineId)}/flights`,
          {
            query: {
              status: query.status,
              page: query.page,
              limit: query.limit,
            },
          },
        );
        return mapPaginatedFlightsDto(dto);
      } catch (err) {
        throw mapApiErrorToDomain(err);
      }
    },
  };
}
