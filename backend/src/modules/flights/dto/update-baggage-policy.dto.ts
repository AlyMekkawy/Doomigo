import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';

import {
  MAX_AMOUNT_MINOR,
  MAX_FREE_BAGS,
} from '../../../config/business.constants';

export class UpdateBaggagePolicyDto {
  @ApiProperty({ minimum: 1, maximum: MAX_AMOUNT_MINOR })
  @IsInt({ message: 'priceMinor must be an integer' })
  @Min(1, { message: 'priceMinor must be at least 1' })
  @Max(MAX_AMOUNT_MINOR, {
    message: `priceMinor must be at most ${MAX_AMOUNT_MINOR}`,
  })
  priceMinor: number;

  @ApiProperty({ minimum: 0, maximum: MAX_FREE_BAGS })
  @IsInt({ message: 'maxExtraBagsPerPassenger must be an integer' })
  @Min(0, { message: 'maxExtraBagsPerPassenger must be at least 0' })
  @Max(MAX_FREE_BAGS, {
    message: `maxExtraBagsPerPassenger must be at most ${MAX_FREE_BAGS}`,
  })
  maxExtraBagsPerPassenger: number;
}
