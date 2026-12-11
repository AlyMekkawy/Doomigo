import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsInt,
  IsString,
  Matches,
  Max,
  Min,
  ValidateBy,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { LOCAL_TIME_REGEX } from '../../../common/schemas/schema.validators';

const hasAnyTime = (dto: UpdateHotelPoliciesDto) =>
  dto.checkInTime !== undefined || dto.checkOutTime !== undefined;

const isProvided = (_dto: object, value: unknown) => value !== undefined;

const HasUniqueThresholds = () =>
  ValidateBy({
    name: 'hasUniqueThresholds',
    validator: {
      validate: (value: unknown) => {
        if (!Array.isArray(value)) return true;
        const days = value.map(
          (tier) =>
            (tier as { daysBeforeCheckIn?: unknown } | null)?.daysBeforeCheckIn,
        );
        return new Set(days).size === days.length;
      },
      defaultMessage: () =>
        'Each cancellation tier needs a different daysBeforeCheckIn',
    },
  });

export class CancellationTierDto {
  @ApiProperty({
    example: 7,
    minimum: 0,
    description:
      'Whole days before check-in from which this tier applies (0 or more, no upper limit); unique within the list',
  })
  @IsInt({ message: 'daysBeforeCheckIn must be an integer' })
  @Min(0, { message: 'daysBeforeCheckIn must be at least 0' })
  daysBeforeCheckIn: number;

  @ApiProperty({
    example: 50,
    minimum: 0,
    maximum: 100,
    description: 'Whole percent of the total refunded',
  })
  @IsInt({ message: 'refundPercent must be an integer' })
  @Min(0, { message: 'refundPercent must be at least 0' })
  @Max(100, { message: 'refundPercent must be at most 100' })
  refundPercent: number;
}

export class UpdateHotelPoliciesDto {
  @ApiPropertyOptional({
    example: '14:00',
    description:
      'Standard check-in time, local to the hotel (HH:mm, 24-hour). Send together with checkOutTime (HTL-09).',
  })
  @ValidateIf(hasAnyTime)
  @IsString({ message: 'Check-in time must be a string' })
  @Matches(LOCAL_TIME_REGEX, {
    message: 'Check-in time must be in HH:mm format',
  })
  checkInTime?: string;

  @ApiPropertyOptional({
    example: '12:00',
    description:
      'Standard check-out time, local to the hotel (HH:mm, 24-hour). Send together with checkInTime (HTL-09).',
  })
  @ValidateIf(hasAnyTime)
  @IsString({ message: 'Check-out time must be a string' })
  @Matches(LOCAL_TIME_REGEX, {
    message: 'Check-out time must be in HH:mm format',
  })
  checkOutTime?: string;

  @ApiPropertyOptional({
    type: [CancellationTierDto],
    description:
      'Replaces the whole cancellation policy (HTL-10). Cancelling at least daysBeforeCheckIn days before check-in refunds refundPercent; the tier with the largest threshold not above the days remaining applies, and none means no refund. An empty list means no refunds.',
  })
  @ValidateIf(isProvided)
  @IsArray({ message: 'Cancellation tiers must be a list' })
  @HasUniqueThresholds()
  @ValidateNested({ each: true })
  @Type(() => CancellationTierDto)
  cancellationTiers?: CancellationTierDto[];
}
