import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

import { MAX_REVIEW_TEXT_LENGTH } from '../../../config/business.constants';

// HTL-23: the review text is trimmed; an empty one means "no written review" (null).
export const toReviewText = ({ value }: { value: unknown }): unknown => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

// HTL-23: "one rating (1-5) and an optional review (max 1000 characters)".
export class CreateReviewDto {
  @ApiProperty({ minimum: 1, maximum: 5, example: 4 })
  @IsInt({ message: 'rating must be a whole number' })
  @Min(1, { message: 'rating must be from 1 to 5' })
  @Max(5, { message: 'rating must be from 1 to 5' })
  rating: number;

  @ApiPropertyOptional({
    maxLength: MAX_REVIEW_TEXT_LENGTH,
    example: 'Lovely view of the Nile and very friendly staff.',
    description: `Optional written review, at most ${MAX_REVIEW_TEXT_LENGTH} characters (trimmed; empty means none)`,
  })
  @IsOptional()
  @Transform(toReviewText)
  @IsString({ message: 'text must be a string' })
  @MaxLength(MAX_REVIEW_TEXT_LENGTH, {
    message: `text must be at most ${MAX_REVIEW_TEXT_LENGTH} characters`,
  })
  text?: string | null;
}
