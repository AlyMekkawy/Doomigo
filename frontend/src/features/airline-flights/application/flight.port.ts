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

/** Capability-focused read port for listing an airline's flights (M-10). */
export interface AirlineFlightsReadPort {
  listFlights(airlineId: string, query: ListAirlineFlightsQuery): Promise<AirlineFlightsPage>;
}

/** Narrow write port for creating a flight and adding its cabins (M-11). */
export interface FlightCreatePort {
  createFlight(input: CreateFlightInput): Promise<AirlineFlight>;
  addCabin(flightId: string, input: CreateCabinInput): Promise<AirlineFlight>;
}

/** Read, edit and cancel one flight (M-11 edit, FLT-05, FLT-06). Cabins are added through FlightCreatePort. */
export interface FlightEditPort {
  getFlight(flightId: string): Promise<FlightDetails>;
  updateFlight(flightId: string, input: UpdateFlightInput): Promise<AirlineFlight>;
  cancelFlight(flightId: string, reason?: string): Promise<FlightCancellation>;
}
