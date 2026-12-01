import type {
  AirlineFlight,
  AirlineFlightsPage,
  CreateCabinInput,
  CreateFlightInput,
  ListAirlineFlightsQuery,
} from "../domain/flight.types.ts";

/** Capability-focused read port for listing an airline's flights (M-10). */
export interface AirlineFlightsReadPort {
  listFlights(airlineId: string, query: ListAirlineFlightsQuery): Promise<AirlineFlightsPage>;
}

/** Narrow write port for creating a flight and adding its cabins (M-11). */
export interface FlightCreatePort {
  createFlight(input: CreateFlightInput): Promise<AirlineFlight>;
  addCabin(flightId: string, input: CreateCabinInput): Promise<AirlineFlight>;
}
