import { ApiProperty } from '@nestjs/swagger';

import { CabinClass } from '../../../common/enums/shared.enums';
import { FlightStatus } from '../flights.enums';

export class CabinFaresResponseDto {
  @ApiProperty({ example: 25000 })
  adultMinor: number;

  @ApiProperty({ example: 25000 })
  childMinor: number;

  @ApiProperty({ example: 2500 })
  infantMinor: number;
}

export class CabinInventoryResponseDto {
  @ApiProperty({ example: '672d2427a1b2c3d4e5f6a7b8' })
  id: string;

  @ApiProperty({ enum: CabinClass, example: CabinClass.ECONOMY })
  cabinClass: CabinClass;

  @ApiProperty({ example: 180 })
  capacity: number;

  @ApiProperty({
    example: 180,
    description: 'Seats remaining: capacity minus booked and held seats',
  })
  seatsAvailable: number;

  @ApiProperty({
    example: 25000,
    description: 'Per-person cabin fare (the adult fare), in minor units',
  })
  priceMinor: number;

  @ApiProperty({
    type: CabinFaresResponseDto,
    description:
      'Adults and children pay priceMinor; infants 10% of it, rounded down (FLT-12)',
  })
  fares: CabinFaresResponseDto;

  @ApiProperty({ example: 'EGP' })
  currency: string;

  @ApiProperty({ example: 1 })
  freeBagCount: number;

  @ApiProperty({ example: 23 })
  maxWeightKgPerBag: number;
}

export class FlightResponseDto {
  @ApiProperty({ example: '672d2427a1b2c3d4e5f6a7b8' })
  id: string;

  @ApiProperty({ example: '672d2427a1b2c3d4e5f6a7b8' })
  airlineId: string;

  @ApiProperty({ example: 'MS777' })
  flightNumber: string;

  @ApiProperty({ example: 'CAI' })
  originAirportId: string;

  @ApiProperty({ example: 'LHR' })
  destinationAirportId: string;

  @ApiProperty({
    example: '2026-11-20T10:00',
    description:
      'Departure as the origin airport clock shows it, in originTimeZone (FLT-03, GEN-06)',
  })
  departureLocal: string;

  @ApiProperty({
    example: '2026-11-20T14:30',
    description:
      'Arrival as the destination airport clock shows it, in destinationTimeZone (FLT-03, GEN-06)',
  })
  arrivalLocal: string;

  @ApiProperty({
    example: 'Africa/Cairo',
    description: "The origin airport's IANA time zone (FLT-02, GEN-06)",
  })
  originTimeZone: string;

  @ApiProperty({
    example: 'Europe/London',
    description: "The destination airport's IANA time zone (FLT-02, GEN-06)",
  })
  destinationTimeZone: string;

  @ApiProperty({
    example: '+02:00',
    description:
      "originTimeZone's UTC offset at the departure (±HH:mm); departureLocal + this offset is departureUtc (GEN-06)",
  })
  departureUtcOffset: string;

  @ApiProperty({
    example: '+00:00',
    description:
      "destinationTimeZone's UTC offset at the arrival (±HH:mm); arrivalLocal + this offset is arrivalUtc (GEN-06)",
  })
  arrivalUtcOffset: string;

  @ApiProperty({ example: '2026-11-20' })
  departureLocalDate: string;

  @ApiProperty({ example: '2026-11-20T08:00:00.000Z' })
  departureUtc: Date;

  @ApiProperty({ example: '2026-11-20T14:30:00.000Z' })
  arrivalUtc: Date;

  @ApiProperty({
    enum: FlightStatus,
    example: FlightStatus.SCHEDULED,
    description:
      'A Scheduled flight whose departure time has passed is shown as DEPARTED (FLT-30)',
  })
  status: FlightStatus;

  @ApiProperty({ type: [CabinInventoryResponseDto] })
  cabins: CabinInventoryResponseDto[];

  @ApiProperty({
    type: Date,
    example: null,
    nullable: true,
    description: 'When the departure or arrival time last changed (FLT-05)',
  })
  lastScheduleChangeAt: Date | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

// FLT-11: the airline a search result belongs to.
export class FlightSearchAirlineDto {
  @ApiProperty({ example: '672d2427a1b2c3d4e5f6a7b8' })
  id: string;

  @ApiProperty({ example: 'EgyptAir' })
  name: string;

  @ApiProperty({ example: 'MS' })
  code: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '/uploads/airline-logo.png',
  })
  logoUrl: string | null;
}

// FLT-11: a flight that matches the search. `cabins` holds only the cabin categories with
// enough seats for the passengers searched for; the user picks one to hold (FLT-22).
export class FlightSearchResultDto extends FlightResponseDto {
  @ApiProperty({ type: FlightSearchAirlineDto })
  airline: FlightSearchAirlineDto;
}

class PlaceDto {
  @ApiProperty({ example: 'cairo' })
  id: string;

  @ApiProperty({ example: 'Cairo' })
  name: string;
}

class CountryDto {
  @ApiProperty({ example: 'EG' })
  code: string;

  @ApiProperty({ example: 'Egypt' })
  name: string;
}

// FLT-17: an airport as the details page names it, from the airport list (FLT-02).
export class FlightDetailsAirportDto {
  @ApiProperty({ example: 'CAI' })
  code: string;

  @ApiProperty({ example: 'Cairo International Airport' })
  name: string;

  @ApiProperty({ type: PlaceDto })
  city: PlaceDto;

  @ApiProperty({ type: CountryDto })
  country: CountryDto;
}

class CancellationTierDto {
  @ApiProperty({ example: 7 })
  daysBeforeDeparture: number;

  @ApiProperty({ example: 50 })
  refundPercent: number;
}

// FLT-17 / FLT-09: the airline's current cancellation policy.
export class FlightDetailsCancellationPolicyDto {
  @ApiProperty({
    example: true,
    description:
      'false when the airline has no policy or no tiers: the refund is 0%',
  })
  refundable: boolean;

  @ApiProperty({
    type: [CancellationTierDto],
    description:
      'Highest threshold first. A cancellation refunds the refundPercent of the tier with the largest daysBeforeDeparture not above the days left before departure; none: no refund',
  })
  tiers: CancellationTierDto[];
}

// FLT-17: the flight details page. The flight (local times and zones, GEN-06; every cabin
// category with price, seats remaining as seatsAvailable, and free baggage) plus these fields.
export class FlightDetailsResponseDto extends FlightResponseDto {
  @ApiProperty({ type: FlightSearchAirlineDto })
  airline: FlightSearchAirlineDto;

  @ApiProperty({ type: FlightDetailsAirportDto })
  originAirport: FlightDetailsAirportDto;

  @ApiProperty({ type: FlightDetailsAirportDto })
  destinationAirport: FlightDetailsAirportDto;

  @ApiProperty({
    example: 390,
    description: 'Flight time in minutes, from the UTC departure and arrival',
  })
  durationMinutes: number;

  @ApiProperty({ type: FlightDetailsCancellationPolicyDto })
  cancellationPolicy: FlightDetailsCancellationPolicyDto;
}

// GEN-05: a page of an airline's flights (GET /api/airlines/:id/flights).
export class FlightPageDto {
  @ApiProperty({ type: [FlightResponseDto] })
  items: FlightResponseDto[];

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 10 })
  limit: number;

  @ApiProperty({ example: 0 })
  total: number;
}

// GEN-05: a page of search results. An empty `items` list (total 0) means "no flights found".
export class FlightSearchPageDto {
  @ApiProperty({ type: [FlightSearchResultDto] })
  items: FlightSearchResultDto[];

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 10 })
  limit: number;

  @ApiProperty({ example: 0 })
  total: number;
}

// FLT-12(a): a round-trip search (returnDate sent): the outbound flights and the return flights
// as two independent pages. Pick one of each; POST /api/flight-bookings checks that the return
// leaves from the outbound's destination after the outbound arrives.
export class RoundTripFlightSearchDto {
  @ApiProperty({
    type: FlightSearchPageDto,
    description: 'Flights from the departure airport on departureDate',
  })
  outbound: FlightSearchPageDto;

  @ApiProperty({
    type: FlightSearchPageDto,
    description:
      'Flights from the arrival airport back to the departure airport on returnDate',
  })
  return: FlightSearchPageDto;
}
