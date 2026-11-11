import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';

import {
  MAX_AMOUNT_MINOR,
  MAX_FREE_BAGS,
} from '../../../config/business.constants';

// FLT-08: "a price per extra bag (>0) and a maximum number of extra bags per passenger (>=0)".
// Both are required: a PUT replaces the whole policy.
export class UpdateBaggagePolicyDto {
  @ApiProperty({
    example: 5000,
    minimum: 1,
    maximum: MAX_AMOUNT_MINOR,
    description:
      'Price of one extra bag, in minor units of the booking currency (> 0)',
  })
  @IsInt({
    message: 'extraBagPriceMinor must be a whole number of minor units',
  })
  @Min(1, { message: 'extraBagPriceMinor must be greater than 0' })
  @Max(MAX_AMOUNT_MINOR, {
    message: `extraBagPriceMinor must be at most ${MAX_AMOUNT_MINOR}`,
  })
  extraBagPriceMinor: number;

  @ApiProperty({
    example: 3,
    minimum: 0,
    maximum: MAX_FREE_BAGS,
    description: 'Maximum number of extra bags one passenger may add (>= 0)',
  })
  @IsInt({ message: 'maxExtraBagsPerPassenger must be a whole number' })
  @Min(0, { message: 'maxExtraBagsPerPassenger cannot be negative' })
  @Max(MAX_FREE_BAGS, {
    message: `maxExtraBagsPerPassenger must be at most ${MAX_FREE_BAGS}`,
  })
  maxExtraBagsPerPassenger: number;
}
