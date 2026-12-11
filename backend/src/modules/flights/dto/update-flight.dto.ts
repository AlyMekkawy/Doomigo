import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsMongoId,
  IsOptional,
  IsString,
  Matches,
  ValidateNested,
} from 'class-validator';

import { toUppercase, trim } from './create-airline.dto';
import { UpdateCabinDto } from './update-cabin.dto';

// FLT-05: one cabin's new price and/or seat count, inside a flight edit.
export class UpdateFlightCabinItemDto extends UpdateCabinDto {
  @ApiProperty({
    example: '672d2427a1b2c3d4e5f6a7b8',
    description: 'Id of the cabin to change (cabins[].id)',
  })
  @Transform(trim)
  @IsMongoId({ message: 'cabinId must be a cabin id' })
  cabinId: string;
}

// FLT-05: a moderator edits departure/arrival times, cabin prices and cabin seat counts of their own
// Scheduled flight. Airports can be changed only while the flight has no booking. The flight number
// and the baggage allowance cannot be edited.
export class UpdateFlightDto {
  @ApiPropertyOptional({
    example: 'CAI',
    description:
      'Origin airport 3-letter IATA code from the airport list, case-insensitive (cannot be changed while seats are booked or held)',
  })
  @Transform(toUppercase)
  @IsOptional()
  @IsString({ message: 'originAirportId must be a string' })
  @Matches(/^[A-Za-z]{3}$/, {
    message: 'originAirportId must be a 3-letter IATA code',
  })
  originAirportId?: string;

  @ApiPropertyOptional({
    example: 'LHR',
    description:
      'Destination airport 3-letter IATA code from the airport list, case-insensitive (cannot be changed while seats are booked or held)',
  })
  @Transform(toUppercase)
  @IsOptional()
  @IsString({ message: 'destinationAirportId must be a string' })
  @Matches(/^[A-Za-z]{3}$/, {
    message: 'destinationAirportId must be a 3-letter IATA code',
  })
  destinationAirportId?: string;

  @ApiPropertyOptional({
    example: '2026-11-20T11:00',
    description:
      'Updated departure in the origin airport local time (YYYY-MM-DDTHH:mm); must be in the future',
  })
  @Transform(trim)
  @IsOptional()
  @IsString({ message: 'departureLocal must be a string' })
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, {
    message: 'departureLocal must match format YYYY-MM-DDTHH:mm',
  })
  departureLocal?: string;

  @ApiPropertyOptional({
    example: '2026-11-20T15:30',
    description:
      'Updated arrival in the destination airport local time (YYYY-MM-DDTHH:mm); after the departure',
  })
  @Transform(trim)
  @IsOptional()
  @IsString({ message: 'arrivalLocal must be a string' })
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, {
    message: 'arrivalLocal must match format YYYY-MM-DDTHH:mm',
  })
  arrivalLocal?: string;

  @ApiPropertyOptional({
    type: [UpdateFlightCabinItemDto],
    minItems: 1,
    maxItems: 4,
    description:
      'Price and/or seat-count changes, one entry per cabin; each entry needs capacity or priceMinor',
  })
  @IsOptional()
  @IsArray({ message: 'cabins must be a list' })
  @ArrayNotEmpty({ message: 'cabins cannot be empty' })
  @ArrayMaxSize(4, { message: 'a flight has at most 4 cabins' })
  @ValidateNested({ each: true })
  @Type(() => UpdateFlightCabinItemDto)
  cabins?: UpdateFlightCabinItemDto[];
}
