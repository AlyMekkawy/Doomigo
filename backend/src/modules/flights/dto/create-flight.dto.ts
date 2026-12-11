import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, Matches } from 'class-validator';

import { toUppercase, trim } from './create-airline.dto';

// FLT-03: an airline moderator creates a flight for their own airline (taken from their
// assignment, never from the request) with a flight number, departure and arrival airports, and
// departure and arrival date-times entered in each airport's local time.
export class CreateFlightDto {
  @ApiProperty({
    example: 'MS777',
    description:
      'Flight number: 2–8 letters or digits, stored uppercase (typically starting with the airline code); unique per airline and local departure date',
  })
  @Transform(toUppercase)
  @IsString({ message: 'flightNumber must be a string' })
  @IsNotEmpty({ message: 'flightNumber is required' })
  @Matches(/^[A-Za-z0-9]{2,8}$/, {
    message: 'flightNumber must be 2 to 8 alphanumeric characters',
  })
  flightNumber: string;

  @ApiProperty({
    example: 'CAI',
    description:
      'Origin airport 3-letter IATA code from the airport list (FLT-02), case-insensitive',
  })
  @Transform(toUppercase)
  @IsString({ message: 'originAirportId must be a string' })
  @IsNotEmpty({ message: 'originAirportId is required' })
  @Matches(/^[A-Za-z]{3}$/, {
    message: 'originAirportId must be a 3-letter IATA code',
  })
  originAirportId: string;

  @ApiProperty({
    example: 'LHR',
    description:
      'Destination airport 3-letter IATA code from the airport list (FLT-02), case-insensitive; not the origin',
  })
  @Transform(toUppercase)
  @IsString({ message: 'destinationAirportId must be a string' })
  @IsNotEmpty({ message: 'destinationAirportId is required' })
  @Matches(/^[A-Za-z]{3}$/, {
    message: 'destinationAirportId must be a 3-letter IATA code',
  })
  destinationAirportId: string;

  @ApiProperty({
    example: '2026-11-20T10:00',
    description:
      'Departure wall-clock date-time in origin airport local time (YYYY-MM-DDTHH:mm); must be in the future',
  })
  @Transform(trim)
  @IsString({ message: 'departureLocal must be a string' })
  @IsNotEmpty({ message: 'departureLocal is required' })
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, {
    message: 'departureLocal must match format YYYY-MM-DDTHH:mm',
  })
  departureLocal: string;

  @ApiProperty({
    example: '2026-11-20T14:30',
    description:
      'Arrival wall-clock date-time in destination airport local time (YYYY-MM-DDTHH:mm); after the departure (compared in UTC)',
  })
  @Transform(trim)
  @IsString({ message: 'arrivalLocal must be a string' })
  @IsNotEmpty({ message: 'arrivalLocal is required' })
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, {
    message: 'arrivalLocal must match format YYYY-MM-DDTHH:mm',
  })
  arrivalLocal: string;
}
