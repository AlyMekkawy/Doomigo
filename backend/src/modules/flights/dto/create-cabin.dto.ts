import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsInt, IsNumber, Max, Min } from 'class-validator';

import { CabinClass } from '../../../common/enums/shared.enums';
import {
  MAX_AMOUNT_MINOR,
  MAX_BAG_WEIGHT_KG,
  MAX_CABIN_SEATS,
  MAX_FREE_BAGS,
} from '../../../config/business.constants';

// FLT-04: a cabin category from the fixed set {Economy, Premium Economy, Business, First}, each at
// most once per flight, with a seat count (whole number > 0), a price (> 0), a free baggage
// allowance (bag count) and a maximum weight (kg) per bag. Every field is required.
export class CreateCabinDto {
  @ApiProperty({
    enum: CabinClass,
    example: CabinClass.ECONOMY,
    description: 'Cabin category (ECONOMY, PREMIUM_ECONOMY, BUSINESS, FIRST)',
  })
  @IsEnum(CabinClass, {
    message:
      'cabinClass must be one of: ECONOMY, PREMIUM_ECONOMY, BUSINESS, FIRST',
  })
  cabinClass: CabinClass;

  @ApiProperty({
    example: 180,
    minimum: 1,
    maximum: MAX_CABIN_SEATS,
    description: 'Seat count (whole number > 0)',
  })
  @IsInt({ message: 'capacity must be a whole number' })
  @Min(1, { message: 'capacity must be greater than 0' })
  @Max(MAX_CABIN_SEATS, {
    message: `capacity must be at most ${MAX_CABIN_SEATS}`,
  })
  capacity: number;

  @ApiProperty({
    example: 25000,
    minimum: 1,
    maximum: MAX_AMOUNT_MINOR,
    description: 'Adult fare in minor units of the booking currency (> 0)',
  })
  @IsInt({ message: 'priceMinor must be a whole number of minor units' })
  @Min(1, { message: 'priceMinor must be greater than 0' })
  @Max(MAX_AMOUNT_MINOR, {
    message: `priceMinor must be at most ${MAX_AMOUNT_MINOR}`,
  })
  priceMinor: number;

  @ApiProperty({
    example: 1,
    minimum: 0,
    maximum: MAX_FREE_BAGS,
    description: 'Free baggage allowance: bags per passenger',
  })
  @IsInt({ message: 'freeBagCount must be a whole number' })
  @Min(0, { message: 'freeBagCount cannot be negative' })
  @Max(MAX_FREE_BAGS, {
    message: `freeBagCount must be at most ${MAX_FREE_BAGS}`,
  })
  freeBagCount: number;

  @ApiProperty({
    example: 23,
    minimum: 0.1,
    maximum: MAX_BAG_WEIGHT_KG,
    description: 'Maximum weight per bag in kg (0.1 or more)',
  })
  @IsNumber(
    { allowNaN: false, allowInfinity: false },
    { message: 'maxWeightKgPerBag must be a number' },
  )
  @Min(0.1, { message: 'maxWeightKgPerBag must be greater than 0' })
  @Max(MAX_BAG_WEIGHT_KG, {
    message: `maxWeightKgPerBag must be at most ${MAX_BAG_WEIGHT_KG}`,
  })
  maxWeightKgPerBag: number;
}
