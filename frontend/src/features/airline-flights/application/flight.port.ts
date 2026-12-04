import type { AirlineFlightsPage, ListAirlineFlightsQuery } from "../domain/flight.types.ts";

/** Capability-focused read port for listing an airline's flights (M-10). */
export interface AirlineFlightsReadPort {
  listFlights(airlineId: string, query: ListAirlineFlightsQuery): Promise<AirlineFlightsPage>;
}
