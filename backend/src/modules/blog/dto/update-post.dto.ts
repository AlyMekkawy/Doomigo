import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';

import {
  MAX_BLOG_BODY_LENGTH,
  MAX_BLOG_TITLE_LENGTH,
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_POST,
} from '../../../config/business.constants';
import { BlogPostStatus } from '../blog.enums';
import { normalizeTags, trim } from './create-post.dto';

const isProvided = (_object: object, value: unknown) => value !== undefined;

// BLG-04: the author edits their own post. Only the fields sent change; same rules as creation.
export class UpdatePostDto {
  @ApiPropertyOptional({ maxLength: MAX_BLOG_TITLE_LENGTH })
  @ValidateIf(isProvided)
  @Transform(trim)
  @IsString({ message: 'Title must be a string' })
  @IsNotEmpty({ message: 'Title is required' })
  @MaxLength(MAX_BLOG_TITLE_LENGTH, {
    message: `Title must be at most ${MAX_BLOG_TITLE_LENGTH} characters`,
  })
  title?: string;

  @ApiPropertyOptional({ maxLength: MAX_BLOG_BODY_LENGTH })
  @ValidateIf(isProvided)
  @Transform(trim)
  @IsString({ message: 'Body must be a string' })
  @IsNotEmpty({ message: 'Body is required' })
  @MaxLength(MAX_BLOG_BODY_LENGTH, {
    message: `Body must be at most ${MAX_BLOG_BODY_LENGTH} characters`,
  })
  body?: string;

  @ApiPropertyOptional({
    type: [String],
    maxItems: MAX_TAGS_PER_POST,
    description: `Replaces the tags. Up to ${MAX_TAGS_PER_POST} distinct tags of at most ${MAX_TAG_LENGTH} characters; stored trimmed, lowercased and de-duplicated.`,
  })
  @ValidateIf(isProvided)
  @Transform(normalizeTags)
  @IsArray({ message: 'Tags must be an array' })
  @ArrayMaxSize(MAX_TAGS_PER_POST, {
    message: `A post can have at most ${MAX_TAGS_PER_POST} distinct tags`,
  })
  @IsString({ each: true })
  @IsNotEmpty({ each: true, message: 'Tags must not be empty' })
  @MaxLength(MAX_TAG_LENGTH, {
    each: true,
    message: `Each tag must be at most ${MAX_TAG_LENGTH} characters`,
  })
  tags?: string[];

  @ApiPropertyOptional({ enum: BlogPostStatus })
  @ValidateIf(isProvided)
  @IsEnum(BlogPostStatus, { message: 'Status must be DRAFT or PUBLISHED' })
  status?: BlogPostStatus;
}
