import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsMongoId,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';

import { toUppercase, trim } from './create-airline.dto';

export class CreateFlightDto {
  @ApiPropertyOptional({
    example: '672d2427a1b2c3d4e5f6a7b8',
    description:
      'Airline ObjectId. Optional for airline moderators (defaults to assigned provider).',
  })
  @Transform(trim)
  @IsOptional()
  @IsMongoId({ message: 'airlineId must be a valid MongoDB ObjectId' })
  airlineId?: string;

  @ApiProperty({
    example: 'MS777',
    description:
      'Flight number (2–8 uppercase alphanumeric characters, typically starting with airline code)',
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
    description: 'Origin airport 3-letter uppercase IATA code',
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
    description: 'Destination airport 3-letter uppercase IATA code',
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
      'Departure wall-clock date-time in origin airport local time (YYYY-MM-DDTHH:mm)',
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
      'Arrival wall-clock date-time in destination airport local time (YYYY-MM-DDTHH:mm)',
  })
  @Transform(trim)
  @IsString({ message: 'arrivalLocal must be a string' })
  @IsNotEmpty({ message: 'arrivalLocal is required' })
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, {
    message: 'arrivalLocal must match format YYYY-MM-DDTHH:mm',
  })
  arrivalLocal: string;
}
