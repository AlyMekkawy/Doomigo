import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsOptional, IsString, Matches, ValidateBy } from 'class-validator';

import { toUppercase, trim } from '../../flights/dto/create-airline.dto';
import {
  SearchFlightsQueryDto,
  isCalendarDate,
} from '../../flights/dto/search-flights-query.dto';
import { ItineraryFlightTripType } from '../itineraries.enums';

const IsLocalDate = (field: string) =>
  ValidateBy({
    name: 'isCalendarDate',
    validator: {
      validate: isCalendarDate,
      defaultMessage: () => `${field} must be a real date in the format YYYY-MM-DD`,
    },
  });

// ITN-26: GET /api/itineraries/:id/flights. The origin, passengers, cabin class and paging follow
// FLT-11/FLT-12 (picked from its query, so the same rules apply); the destination and the
// default dates come from the itinerary. FLT-15's price range and sorting are not part of ITN-26.
export class SearchItineraryFlightsQueryDto extends PickType(SearchFlightsQueryDto, [
  'originAirportId',
  'cabinClass',
  'adults',
  'children',
  'infants',
  'page',
  'limit',
] as const) {
  @ApiProperty({ enum: ItineraryFlightTripType, example: ItineraryFlightTripType.ROUND_TRIP })
  @Transform(toUppercase)
  @IsEnum(ItineraryFlightTripType, { message: 'tripType must be ONE_WAY or ROUND_TRIP' })
  tripType: ItineraryFlightTripType;

  @ApiPropertyOptional({
    example: 'DXB',
    description:
      "An airport of the first day's city (FLT-02 list). Optional when that city has only one airport.",
  })
  @IsOptional()
  @Transform(toUppercase)
  @IsString({ message: 'destinationAirportId must be a string' })
  @Matches(/^[A-Z]{3}$/, { message: 'destinationAirportId must be a 3-letter IATA code' })
  destinationAirportId?: string;

  @ApiPropertyOptional({
    example: '2027-03-30',
    description:
      "Outbound date (YYYY-MM-DD, local at the departure airport); defaults to the itinerary's start date.",
  })
  @IsOptional()
  @Transform(trim)
  @IsLocalDate('departureDate')
  departureDate?: string;

  @ApiPropertyOptional({
    example: '2027-04-01',
    description:
      "ROUND_TRIP only. Return date (YYYY-MM-DD, local at the arrival airport); defaults to the last day's date.",
  })
  @IsOptional()
  @Transform(trim)
  @IsLocalDate('returnDate')
  returnDate?: string;
}
