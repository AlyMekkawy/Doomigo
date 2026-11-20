import { ApiPropertyOptional } from '@nestjs/swagger';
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
import { toReviewText } from './create-review.dto';

// HTL-23: "later edit" the rating and/or the written review, with the same rules as when
// submitting it. At least one field is required (checked in ReviewsController). A null or empty
// text removes the written review and keeps the rating.
export class UpdateReviewDto {
  @ApiPropertyOptional({
    example: 5,
    minimum: MIN_REVIEW_RATING,
    maximum: MAX_REVIEW_RATING,
    description: `A whole number from ${MIN_REVIEW_RATING} to ${MAX_REVIEW_RATING}`,
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt({ message: 'Rating must be a whole number' })
  @Min(MIN_REVIEW_RATING, {
    message: `Rating must be at least ${MIN_REVIEW_RATING}`,
  })
  @Max(MAX_REVIEW_RATING, {
    message: `Rating must be at most ${MAX_REVIEW_RATING}`,
  })
  rating?: number;

  @ApiPropertyOptional({
    example: 'Even better on a second look.',
    maxLength: MAX_REVIEW_TEXT_LENGTH,
    nullable: true,
    description: `Trimmed; at most ${MAX_REVIEW_TEXT_LENGTH} characters. Empty, whitespace only or null removes the written review.`,
  })
  @Transform(toReviewText)
  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsString({ message: 'Review must be a string' })
  @MaxLength(MAX_REVIEW_TEXT_LENGTH, {
    message: `Review must be at most ${MAX_REVIEW_TEXT_LENGTH} characters`,
  })
  text?: string | null;
}
