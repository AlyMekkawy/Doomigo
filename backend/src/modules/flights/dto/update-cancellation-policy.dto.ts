import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  Max,
  Min,
  ValidateBy,
  ValidateNested,
} from 'class-validator';

// FLT-09: at most this many tiers in one policy (an input bound, not set by the requirement).
export const MAX_CANCELLATION_TIERS = 20;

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

// FLT-09: "each with a unique days-before-departure threshold (integer >=0) and a refund
// percentage (0-100%)".
export class AirlineCancellationTierDto {
  @ApiProperty({
    example: 7,
    minimum: 0,
    maximum: 3650,
    description:
      'Whole days before departure from which this tier applies; unique within the list',
  })
  @IsInt({ message: 'daysBeforeDeparture must be an integer' })
  @Min(0, { message: 'daysBeforeDeparture must be at least 0' })
  @Max(3650, { message: 'daysBeforeDeparture must be at most 3650' })
  daysBeforeDeparture: number;

  @ApiProperty({
    example: 50,
    minimum: 0,
    maximum: 100,
    description: 'Whole percentage of the amount paid that is refunded',
  })
  @IsInt({ message: 'refundPercent must be an integer' })
  @Min(0, { message: 'refundPercent must be at least 0' })
  @Max(100, { message: 'refundPercent must be at most 100' })
  refundPercent: number;
}

// FLT-09: PUT /api/airlines/:id/cancellation-policy replaces the whole policy.
export class UpdateCancellationPolicyDto {
  @ApiProperty({
    type: [AirlineCancellationTierDto],
    maxItems: MAX_CANCELLATION_TIERS,
    description:
      'Replaces the whole cancellation policy (FLT-09). Cancelling at least daysBeforeDeparture days before departure refunds refundPercent; the tier with the highest threshold not above the days remaining applies, and none means no refund. An empty list means no refunds.',
  })
  @IsArray({ message: 'cancellationTiers must be a list' })
  @ArrayMaxSize(MAX_CANCELLATION_TIERS, {
    message: `At most ${MAX_CANCELLATION_TIERS} cancellation tiers`,
  })
  @HasUniqueThresholds()
  @ValidateNested({ each: true })
  @Type(() => AirlineCancellationTierDto)
  cancellationTiers: AirlineCancellationTierDto[];
}
