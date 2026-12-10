import type { ApiInit } from "../../../lib/api.ts";
import { mapApiErrorToDomain } from "../../../shared/http/map-api-error.ts";
import type {
  AirlineFlightsReadPort,
  FlightCreatePort,
  FlightEditPort,
} from "../application/flight.port.ts";
import type {
  AirlineFlight,
  AirlineFlightsPage,
  CreateCabinInput,
  CreateFlightInput,
  FlightCancellation,
  FlightDetails,
  ListAirlineFlightsQuery,
  UpdateFlightInput,
} from "../domain/flight.types.ts";
import {
  mapFlightDetailsDto,
  mapFlightDto,
  mapPaginatedFlightsDto,
  type FlightDetailsDto,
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

/** HTTP adapter for FlightEditPort (GET and PATCH /flights/:id, POST /flights/:id/cancel). */
export function createFlightEditHttpGateway(request: HttpRequest): FlightEditPort {
  const path = (flightId: string) => `/flights/${encodeURIComponent(flightId)}`;
  return {
    async getFlight(flightId: string): Promise<FlightDetails> {
      try {
        return mapFlightDetailsDto(await request<FlightDetailsDto>(path(flightId)));
      } catch (err) {
        throw mapApiErrorToDomain(err);
      }
    },
    async updateFlight(flightId: string, input: UpdateFlightInput): Promise<AirlineFlight> {
      try {
        return mapFlightDto(
          await request<FlightResponseDto>(path(flightId), { method: "PATCH", body: input }),
        );
      } catch (err) {
        throw mapApiErrorToDomain(err);
      }
    },
    async cancelFlight(flightId: string, reason?: string): Promise<FlightCancellation> {
      try {
        const dto = await request<{
          flight: FlightResponseDto;
          cancelledBookings: number;
          expiredBookings: number;
        }>(`${path(flightId)}/cancel`, {
          method: "POST",
          body: { confirm: true, ...(reason?.trim() ? { reason: reason.trim() } : {}) },
        });
        return { ...dto, flight: mapFlightDto(dto.flight) };
      } catch (err) {
        throw mapApiErrorToDomain(err);
      }
    },
  };
}
