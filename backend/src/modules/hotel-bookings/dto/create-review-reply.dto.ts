import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

import { MAX_REVIEW_REPLY_LENGTH } from '../../../config/business.constants';

// HTL-26: "reply to a review". The text is trimmed and must not be empty.
export class CreateReviewReplyDto {
  @ApiProperty({
    example: 'Thank you for staying with us; we hope to welcome you back soon.',
    maxLength: MAX_REVIEW_REPLY_LENGTH,
    description: `The reply, trimmed; 1 to ${MAX_REVIEW_REPLY_LENGTH} characters`,
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString({ message: 'The reply must be text' })
  @IsNotEmpty({ message: 'The reply must not be empty' })
  @MaxLength(MAX_REVIEW_REPLY_LENGTH, {
    message: `The reply must be at most ${MAX_REVIEW_REPLY_LENGTH} characters`,
  })
  text: string;
}
