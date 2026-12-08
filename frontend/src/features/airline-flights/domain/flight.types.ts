// One definition, shared with StatusBadge's lookup, so a new status can't be missing there.
import type { FlightStatus } from "../../../lib/status.ts";

export type { FlightStatus };

export type CabinClass = "ECONOMY" | "PREMIUM_ECONOMY" | "BUSINESS" | "FIRST";

export type CabinInventory = {
  id: string;
  cabinClass: CabinClass;
  capacity: number;
  seatsAvailable: number;
  priceMinor: number;
  currency: string;
  freeBagCount: number;
  maxWeightKgPerBag: number;
};

export type AirlineFlight = {
  id: string;
  airlineId: string;
  flightNumber: string;
  originAirportId: string;
  destinationAirportId: string;
  departureLocal: string;
  arrivalLocal: string;
  originTimeZone: string;
  destinationTimeZone: string;
  departureUtcOffset: string;
  arrivalUtcOffset: string;
  departureLocalDate: string;
  departureUtc: string;
  arrivalUtc: string;
  status: FlightStatus;
  cabins: CabinInventory[];
  lastScheduleChangeAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AirlineFlightsPage = {
  items: AirlineFlight[];
  page: number;
  limit: number;
  total: number;
};

export type ListAirlineFlightsQuery = {
  status?: FlightStatus;
  page: number;
  limit: number;
};

export type AirportZoneInfo = {
  iataCode: string;
  name: string;
  timeZone: string;
};

export type CreateFlightInput = {
  flightNumber: string;
  originAirportId: string;
  destinationAirportId: string;
  departureLocal: string;
  arrivalLocal: string;
};

export type CreateCabinInput = {
  cabinClass: CabinClass;
  capacity: number;
  priceMinor: number;
  freeBagCount: number;
  maxWeightKgPerBag: number;
};
