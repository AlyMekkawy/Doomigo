import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsNumber, IsOptional, Min } from 'class-validator';

export class UpdateCabinDto {
  @ApiPropertyOptional({
    example: 190,
    description:
      'Updated total seat capacity (cannot be reduced below heldCount + confirmedCount)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'capacity must be an integer' })
  @Min(1, { message: 'capacity must be at least 1' })
  capacity?: number;

  @ApiPropertyOptional({
    example: 28000,
    description:
      'Updated base fare in minor currency units (e.g. 28000 = $280.00)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'priceMinor must be an integer' })
  @Min(1, { message: 'priceMinor must be at least 1' })
  priceMinor?: number;

  @ApiPropertyOptional({
    example: 2,
    description: 'Updated free checked bags included per passenger',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'freeBagCount must be an integer' })
  @Min(0, { message: 'freeBagCount must be >= 0' })
  freeBagCount?: number;

  @ApiPropertyOptional({
    example: 32,
    description: 'Updated maximum weight per bag in kg',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'maxWeightKgPerBag must be a number' })
  @Min(0.1, { message: 'maxWeightKgPerBag must be greater than 0' })
  maxWeightKgPerBag?: number;
}
