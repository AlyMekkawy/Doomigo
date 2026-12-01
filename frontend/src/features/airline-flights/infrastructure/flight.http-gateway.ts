import type { ApiInit } from "../../../lib/api.ts";
import { mapApiErrorToDomain } from "../../../shared/http/map-api-error.ts";
import type {
  AirlineFlightsReadPort,
  FlightCreatePort,
} from "../application/flight.port.ts";
import type {
  AirlineFlight,
  AirlineFlightsPage,
  CreateCabinInput,
  CreateFlightInput,
  ListAirlineFlightsQuery,
} from "../domain/flight.types.ts";
import {
  mapFlightDto,
  mapPaginatedFlightsDto,
  type FlightResponseDto,
  type PaginatedFlightsDto,
} from "./flight.mapper.ts";

export type HttpRequest = <T = void>(path: string, init?: ApiInit) => Promise<T>;

async function postFlightMutation(
  request: HttpRequest,
  path: string,
  body: unknown,
): Promise<AirlineFlight> {
  try {
    const dto = await request<FlightResponseDto>(path, { method: "POST", body });
    return mapFlightDto(dto);
  } catch (err) {
    throw mapApiErrorToDomain(err);
  }
}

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

/** HTTP adapter for FlightCreatePort (POST /flights and POST /flights/:id/cabins). */
export function createFlightCreateHttpGateway(request: HttpRequest): FlightCreatePort {
  return {
    createFlight(input: CreateFlightInput): Promise<AirlineFlight> {
      return postFlightMutation(request, "/flights", input);
    },
    addCabin(flightId: string, input: CreateCabinInput): Promise<AirlineFlight> {
      return postFlightMutation(
        request,
        `/flights/${encodeURIComponent(flightId)}/cabins`,
        input,
      );
    },
  };
}
