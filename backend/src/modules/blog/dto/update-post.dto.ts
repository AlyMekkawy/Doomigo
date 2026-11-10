import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsMongoId,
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

// Only omitted fields are skipped: an explicit null or blank value is validated (and rejected).
const isProvided = (_object: object, value: unknown) => value !== undefined;

// BLG-04: edit your own post. Only the fields sent change; the same rules as BLG-01 apply.
export class UpdatePostDto {
  @ApiPropertyOptional({ example: 'My first trip', maxLength: MAX_BLOG_TITLE_LENGTH })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'Title must be a string' })
  @IsNotEmpty({ message: 'Title cannot be blank' })
  @MaxLength(MAX_BLOG_TITLE_LENGTH, {
    message: `Title must be at most ${MAX_BLOG_TITLE_LENGTH} characters`,
  })
  title?: string;

  @ApiPropertyOptional({ maxLength: MAX_BLOG_BODY_LENGTH })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'Body must be a string' })
  @IsNotEmpty({ message: 'Body cannot be blank' })
  @MaxLength(MAX_BLOG_BODY_LENGTH, {
    message: `Body must be at most ${MAX_BLOG_BODY_LENGTH} characters`,
  })
  body?: string;

  @ApiPropertyOptional({
    type: [String],
    maxItems: MAX_TAGS_PER_POST,
    example: ['cairo', 'food'],
    description: `Replaces the tags. Up to ${MAX_TAGS_PER_POST} distinct tags of at most ${MAX_TAG_LENGTH} characters; stored trimmed, lowercased and de-duplicated (BLG-08). [] removes all tags.`,
  })
  @Transform(normalizeTags)
  @ValidateIf(isProvided)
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

  @ApiPropertyOptional({
    enum: BlogPostStatus,
    description:
      'PUBLISHED publishes a draft (publishedAt is set on the first publish only); DRAFT unpublishes.',
  })
  @ValidateIf(isProvided)
  @IsEnum(BlogPostStatus, { message: 'Status must be DRAFT or PUBLISHED' })
  status?: BlogPostStatus;

  // BLG-13 (bonus): unlike the fields above, null is meaningful here: it detaches the itinerary.
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '6650f1c2a1b2c3d4e5f60718',
    description:
      'Attach an itinerary to the post (BLG-13): any PUBLIC itinerary whose owner is active, or one of your own. null detaches it.',
  })
  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsMongoId({ message: 'itineraryId must be a valid id' })
  itineraryId?: string | null;
}
