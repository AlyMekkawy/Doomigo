import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

import {
  MAX_REVIEW_RATING,
  MAX_REVIEW_TEXT_LENGTH,
  MIN_REVIEW_RATING,
} from '../../../config/business.constants';

// The written review is trimmed; an empty or whitespace-only one means "no written review".
export const toReviewText = ({ value }: { value: unknown }): unknown => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

// HTL-23: "one rating (1-5) and an optional review (max 1000 characters)".
export class CreateReviewDto {
  @ApiProperty({
    example: 4,
    minimum: MIN_REVIEW_RATING,
    maximum: MAX_REVIEW_RATING,
    description: `A whole number from ${MIN_REVIEW_RATING} to ${MAX_REVIEW_RATING}`,
  })
  @IsInt({ message: 'Rating must be a whole number' })
  @Min(MIN_REVIEW_RATING, {
    message: `Rating must be at least ${MIN_REVIEW_RATING}`,
  })
  @Max(MAX_REVIEW_RATING, {
    message: `Rating must be at most ${MAX_REVIEW_RATING}`,
  })
  rating: number;

  @ApiPropertyOptional({
    example: 'Spotless rooms and a friendly front desk.',
    maxLength: MAX_REVIEW_TEXT_LENGTH,
    nullable: true,
    description: `Optional. Trimmed; at most ${MAX_REVIEW_TEXT_LENGTH} characters. Empty, whitespace only or null means no written review.`,
  })
  @Transform(toReviewText)
  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsString({ message: 'Review must be a string' })
  @MaxLength(MAX_REVIEW_TEXT_LENGTH, {
    message: `Review must be at most ${MAX_REVIEW_TEXT_LENGTH} characters`,
  })
  text?: string | null;
}
