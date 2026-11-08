import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsNumber, IsOptional, Min } from 'class-validator';

import { CabinClass } from '../../../common/enums/shared.enums';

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
    description: 'Total seat capacity in this cabin (must be > 0)',
  })
  @Type(() => Number)
  @IsInt({ message: 'capacity must be an integer' })
  @Min(1, { message: 'capacity must be at least 1' })
  capacity: number;

  @ApiProperty({
    example: 25000,
    description:
      'Base adult fare in minor currency units (e.g. 25000 = $250.00)',
  })
  @Type(() => Number)
  @IsInt({ message: 'priceMinor must be an integer' })
  @Min(1, { message: 'priceMinor must be at least 1' })
  priceMinor: number;

  @ApiPropertyOptional({
    example: 1,
    default: 0,
    description: 'Number of free checked bags included per passenger (>= 0)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'freeBagCount must be an integer' })
  @Min(0, { message: 'freeBagCount must be >= 0' })
  freeBagCount?: number;

  @ApiPropertyOptional({
    example: 23,
    default: 23,
    description: 'Maximum weight per bag in kilograms (> 0)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'maxWeightKgPerBag must be a number' })
  @Min(0.1, { message: 'maxWeightKgPerBag must be greater than 0' })
  maxWeightKgPerBag?: number;
}
