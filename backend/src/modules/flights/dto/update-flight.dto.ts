import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsInt,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';

import { toUppercase, trim } from './create-airline.dto';

export class UpdateFlightCabinItemDto {
  @ApiPropertyOptional({
    example: '672d2427a1b2c3d4e5f6a7b8',
    description: 'Cabin ObjectId to update',
  })
  @Transform(trim)
  @IsMongoId({ message: 'cabinId must be a valid MongoDB ObjectId' })
  cabinId: string;

  @ApiPropertyOptional({
    example: 190,
    description: 'Updated seat capacity',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'capacity must be an integer' })
  @Min(1, { message: 'capacity must be at least 1' })
  capacity?: number;

  @ApiPropertyOptional({
    example: 28000,
    description: 'Updated base adult fare minor units',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'priceMinor must be an integer' })
  @Min(1, { message: 'priceMinor must be at least 1' })
  priceMinor?: number;

  @ApiPropertyOptional({
    example: 2,
    description: 'Updated free bag count',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'freeBagCount must be an integer' })
  @Min(0, { message: 'freeBagCount must be >= 0' })
  freeBagCount?: number;

  @ApiPropertyOptional({
    example: 25,
    description: 'Updated max weight per bag (kg)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'maxWeightKgPerBag must be a number' })
  @Min(0.1, { message: 'maxWeightKgPerBag must be greater than 0' })
  maxWeightKgPerBag?: number;
}

export class UpdateFlightDto {
  @ApiPropertyOptional({
    example: 'MS778',
    description: 'Flight number (2–8 alphanumeric characters)',
  })
  @Transform(toUppercase)
  @IsOptional()
  @IsString({ message: 'flightNumber must be a string' })
  @Matches(/^[A-Za-z0-9]{2,8}$/, {
    message: 'flightNumber must be 2 to 8 alphanumeric characters',
  })
  flightNumber?: string;

  @ApiPropertyOptional({
    example: 'CAI',
    description:
      'Origin airport 3-letter IATA code (cannot be changed if bookings exist)',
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
      'Destination airport 3-letter IATA code (cannot be changed if bookings exist)',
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
    description: 'Updated departure local time (YYYY-MM-DDTHH:mm)',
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
    description: 'Updated arrival local time (YYYY-MM-DDTHH:mm)',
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
    description: 'Optional batch updates to flight cabins',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateFlightCabinItemDto)
  cabins?: UpdateFlightCabinItemDto[];
}
