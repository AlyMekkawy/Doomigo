import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';

import {
  IsArray,
  IsInt,
  Max,
  Min,
  ValidateBy,
  ValidateNested,
} from 'class-validator';

const HasUniqueThresholds = () =>
  ValidateBy({
    name: 'hasUniqueThresholds',
    validator: {
      validate: (value: unknown) => {
        if (!Array.isArray(value)) return true;
        const days = value.map(
          (tier) =>
            (tier as { daysBeforeDeparture?: unknown } | null)
              ?.daysBeforeDeparture,
        );
        return new Set(days).size === days.length;
      },
      defaultMessage: () =>
        'Each cancellation tier needs a different daysBeforeDeparture',
    },
  });

export class CancellationTierDto {
  @ApiProperty({
    example: 7,
    minimum: 0,
    description:
      'Whole days before departure from which this tier applies; unique within the list',
  })
  @IsInt({ message: 'daysBeforeDeparture must be an integer' })
  @Min(0, { message: 'daysBeforeDeparture must be at least 0' })
  daysBeforeDeparture: number;

  @ApiProperty({ example: 50, minimum: 0, maximum: 100 })
  @IsInt({ message: 'refundPercent must be an integer' })
  @Min(0, { message: 'refundPercent must be at least 0' })
  @Max(100, { message: 'refundPercent must be at most 100' })
  refundPercent: number;
}

export class UpdateCancellationPolicyDto {
  @ApiProperty({
    type: [CancellationTierDto],
    description:
      'Replaces the whole cancellation policy (FLT-09). Cancelling at least daysBeforeDeparture days before departure refunds refundPercent; the tier with the largest threshold not above the days remaining applies, and none means no refund. An empty list means no refunds.',
  })
  @IsArray({ message: 'Cancellation tiers must be a list' })
  @HasUniqueThresholds()
  @ValidateNested({ each: true })
  @Type(() => CancellationTierDto)
  cancellationTiers: CancellationTierDto[];
}
