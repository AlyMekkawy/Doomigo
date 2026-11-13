import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

import { MAX_REVIEW_TEXT_LENGTH } from '../../../config/business.constants';
import { toReviewText } from './create-review.dto';

// HTL-23: "later edit ... it". At least one field (checked by the service); text null (or
// empty) removes the written review and keeps the rating.
export class UpdateReviewDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 5, example: 5 })
  @IsOptional()
  @IsInt({ message: 'rating must be a whole number' })
  @Min(1, { message: 'rating must be from 1 to 5' })
  @Max(5, { message: 'rating must be from 1 to 5' })
  rating?: number;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: MAX_REVIEW_TEXT_LENGTH,
    description: `New written review, at most ${MAX_REVIEW_TEXT_LENGTH} characters; null or empty removes it`,
  })
  @IsOptional()
  @Transform(toReviewText)
  @IsString({ message: 'text must be a string' })
  @MaxLength(MAX_REVIEW_TEXT_LENGTH, {
    message: `text must be at most ${MAX_REVIEW_TEXT_LENGTH} characters`,
  })
  text?: string | null;
}
