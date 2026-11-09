import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

import {
  MAX_BLOG_BODY_LENGTH,
  MAX_BLOG_TITLE_LENGTH,
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_POST,
} from '../../../config/business.constants';
import { BlogPostStatus } from '../blog.enums';

export const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// BLG-08: tags are stored trimmed, lowercased and de-duplicated (SCHEMA.md §9.1), so they
// are normalised the same way before validation and the 5-tag limit counts distinct tags.
export const normalizeTags = ({ value }: { value: unknown }) => {
  if (!Array.isArray(value)) return value;
  const normalized = value.map((item: unknown) =>
    typeof item === 'string' ? item.trim().toLowerCase() : item,
  );
  return [...new Set(normalized)];
};

// BLG-01: create a blog post as a draft or published.
export class CreatePostDto {
  @ApiProperty({ example: 'My first trip', maxLength: MAX_BLOG_TITLE_LENGTH })
  @Transform(trim)
  @IsString({ message: 'Title must be a string' })
  @IsNotEmpty({ message: 'Title is required' })
  @MaxLength(MAX_BLOG_TITLE_LENGTH, {
    message: `Title must be at most ${MAX_BLOG_TITLE_LENGTH} characters`,
  })
  title: string;

  @ApiProperty({ maxLength: MAX_BLOG_BODY_LENGTH })
  @Transform(trim)
  @IsString({ message: 'Body must be a string' })
  @IsNotEmpty({ message: 'Body is required' })
  @MaxLength(MAX_BLOG_BODY_LENGTH, {
    message: `Body must be at most ${MAX_BLOG_BODY_LENGTH} characters`,
  })
  body: string;

  @ApiPropertyOptional({
    type: [String],
    maxItems: MAX_TAGS_PER_POST,
    example: ['cairo', 'food'],
    description: `Up to ${MAX_TAGS_PER_POST} distinct tags of at most ${MAX_TAG_LENGTH} characters; stored trimmed, lowercased and de-duplicated (BLG-08)`,
  })
  @IsOptional()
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

  @ApiPropertyOptional({ enum: BlogPostStatus, default: BlogPostStatus.DRAFT })
  @IsOptional()
  @IsEnum(BlogPostStatus, { message: 'Status must be DRAFT or PUBLISHED' })
  status?: BlogPostStatus;
}
