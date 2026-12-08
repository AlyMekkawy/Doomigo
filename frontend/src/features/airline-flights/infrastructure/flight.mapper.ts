import type {
  AirlineFlight,
  AirlineFlightsPage,
  CabinClass,
  CabinInventory,
  FlightAirport,
  FlightDetails,
  FlightStatus,
} from "../domain/flight.types.ts";

export type CabinInventoryDto = {
  id: string;
  cabinClass: CabinClass;
  capacity: number;
  seatsAvailable: number;
  priceMinor: number;
  currency: string;
  freeBagCount: number;
  maxWeightKgPerBag: number;
};

export type FlightResponseDto = {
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
  cabins: CabinInventoryDto[];
  lastScheduleChangeAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PaginatedFlightsDto = {
  items: FlightResponseDto[];
  page: number;
  limit: number;
  total: number;
};

function mapCabinDto(dto: CabinInventoryDto): CabinInventory {
  return {
    id: dto.id,
    cabinClass: dto.cabinClass,
    capacity: dto.capacity,
    seatsAvailable: dto.seatsAvailable,
    priceMinor: dto.priceMinor,
    currency: dto.currency,
    freeBagCount: dto.freeBagCount,
    maxWeightKgPerBag: dto.maxWeightKgPerBag,
  };
}

/** Maps a NestJS FlightResponseDto into the AirlineFlight domain entity. */
export function mapFlightDto(dto: FlightResponseDto): AirlineFlight {
  return {
    id: dto.id,
    airlineId: dto.airlineId,
    flightNumber: dto.flightNumber,
    originAirportId: dto.originAirportId,
    destinationAirportId: dto.destinationAirportId,
    departureLocal: dto.departureLocal,
    arrivalLocal: dto.arrivalLocal,
    originTimeZone: dto.originTimeZone,
    destinationTimeZone: dto.destinationTimeZone,
    departureUtcOffset: dto.departureUtcOffset,
    arrivalUtcOffset: dto.arrivalUtcOffset,
    departureLocalDate: dto.departureLocalDate,
    departureUtc: dto.departureUtc,
    arrivalUtc: dto.arrivalUtc,
    status: dto.status,
    cabins: Array.isArray(dto.cabins) ? dto.cabins.map(mapCabinDto) : [],
    lastScheduleChangeAt: dto.lastScheduleChangeAt ?? null,
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
  };
}

/** Maps a paginated airline flights DTO payload into AirlineFlightsPage. */
export function mapPaginatedFlightsDto(dto: PaginatedFlightsDto): AirlineFlightsPage {
  return {
    items: Array.isArray(dto.items) ? dto.items.map(mapFlightDto) : [],
    page: dto.page,
    limit: dto.limit,
    total: dto.total,
  };
}

type FlightDetailsAirportDto = {
  code: string;
  name: string;
  city: { id: string; name: string };
  country: { code: string; name: string };
};

export type FlightDetailsDto = FlightResponseDto & {
  originAirport: FlightDetailsAirportDto;
  destinationAirport: FlightDetailsAirportDto;
};

const mapAirport = (dto: FlightDetailsAirportDto, timeZone: string): FlightAirport => ({
  iataCode: dto.code,
  name: dto.name,
  city: dto.city,
  country: dto.country,
  timeZone,
});

/** Maps GET /flights/:id into FlightDetails; each airport takes its flight-side time zone. */
export function mapFlightDetailsDto(dto: FlightDetailsDto): FlightDetails {
  return {
    ...mapFlightDto(dto),
    originAirport: mapAirport(dto.originAirport, dto.originTimeZone),
    destinationAirport: mapAirport(dto.destinationAirport, dto.destinationTimeZone),
  };
}
