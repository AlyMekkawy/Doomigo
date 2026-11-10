import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, Max, Min, ValidateIf } from 'class-validator';

import {
  MAX_AMOUNT_MINOR,
  MAX_CABIN_SEATS,
} from '../../../config/business.constants';

const isProvided = (_object: object, value: unknown) => value !== undefined;

// FLT-05: of a cabin, only its price and its seat count can be edited. A seat count cannot go
// below the seats already booked or held; a price change does not affect existing bookings.
export class UpdateCabinDto {
  @ApiPropertyOptional({
    example: 190,
    minimum: 1,
    maximum: MAX_CABIN_SEATS,
    description: 'New seat count; not below the seats already booked or held',
  })
  @ValidateIf(isProvided)
  @IsInt({ message: 'capacity must be a whole number' })
  @Min(1, { message: 'capacity must be greater than 0' })
  @Max(MAX_CABIN_SEATS, {
    message: `capacity must be at most ${MAX_CABIN_SEATS}`,
  })
  capacity?: number;

  @ApiPropertyOptional({
    example: 28000,
    minimum: 1,
    maximum: MAX_AMOUNT_MINOR,
    description:
      'New adult fare in minor units (> 0); existing bookings keep their price',
  })
  @ValidateIf(isProvided)
  @IsInt({ message: 'priceMinor must be a whole number of minor units' })
  @Min(1, { message: 'priceMinor must be greater than 0' })
  @Max(MAX_AMOUNT_MINOR, {
    message: `priceMinor must be at most ${MAX_AMOUNT_MINOR}`,
  })
  priceMinor?: number;
}
