import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

import { MAX_COMMENT_BODY_LENGTH } from '../../../config/business.constants';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// BLG-05: a comment on a published post, non-empty and at most 500 characters.
export class CreateCommentDto {
  @ApiProperty({
    example: 'Great tips, thanks!',
    maxLength: MAX_COMMENT_BODY_LENGTH,
    description: `Trimmed; must not be empty, at most ${MAX_COMMENT_BODY_LENGTH} characters`,
  })
  @Transform(trim)
  @IsString({ message: 'Comment must be a string' })
  @IsNotEmpty({ message: 'Comment must not be empty' })
  @MaxLength(MAX_COMMENT_BODY_LENGTH, {
    message: `Comment must be at most ${MAX_COMMENT_BODY_LENGTH} characters`,
  })
  body: string;
}
