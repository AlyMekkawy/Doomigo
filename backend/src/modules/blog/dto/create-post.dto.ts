import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { ImageMimeType } from '../../../common/schemas/image.schema';
import {
  MAX_BLOG_BODY_LENGTH,
  MAX_BLOG_TITLE_LENGTH,
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_ENTITY,
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_POST,
} from '../../../config/business.constants';
import { BlogPostStatus } from '../blog.enums';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const trimEach = ({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? value.map((item: unknown) =>
        typeof item === 'string' ? item.trim() : item,
      )
    : value;

// BLG-01: metadata of an already-uploaded image (no upload handling here).
export class CreatePostImageDto {
  @ApiProperty({ example: 'https://cdn.example.com/posts/a.jpg' })
  @IsString()
  @IsNotEmpty()
  url: string;

  @ApiProperty({ example: 'posts/a.jpg' })
  @IsString()
  @IsNotEmpty()
  storageKey: string;

  @ApiProperty({ enum: ImageMimeType })
  @IsEnum(ImageMimeType, { message: 'Image type must be jpeg, png or webp' })
  mimeType: ImageMimeType;

  @ApiProperty({ example: 120000, maximum: MAX_IMAGE_BYTES })
  @IsInt()
  @Min(1)
  @Max(MAX_IMAGE_BYTES, {
    message: `Image size must be at most ${MAX_IMAGE_BYTES} bytes`,
  })
  sizeBytes: number;
}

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

  @ApiPropertyOptional({ type: [String], maxItems: MAX_TAGS_PER_POST })
  @IsOptional()
  @Transform(trimEach)
  @IsArray({ message: 'Tags must be an array' })
  @ArrayMaxSize(MAX_TAGS_PER_POST, {
    message: `A post can have at most ${MAX_TAGS_PER_POST} tags`,
  })
  @IsString({ each: true })
  @IsNotEmpty({ each: true, message: 'Tags must not be empty' })
  @MaxLength(MAX_TAG_LENGTH, {
    each: true,
    message: `Each tag must be at most ${MAX_TAG_LENGTH} characters`,
  })
  tags?: string[];

  @ApiPropertyOptional({
    type: [CreatePostImageDto],
    maxItems: MAX_IMAGES_PER_ENTITY,
  })
  @IsOptional()
  @IsArray({ message: 'Images must be an array' })
  @ArrayMaxSize(MAX_IMAGES_PER_ENTITY, {
    message: `A post can have at most ${MAX_IMAGES_PER_ENTITY} images`,
  })
  @ValidateNested({ each: true })
  @Type(() => CreatePostImageDto)
  images?: CreatePostImageDto[];

  @ApiPropertyOptional({ enum: BlogPostStatus, default: BlogPostStatus.DRAFT })
  @IsOptional()
  @IsEnum(BlogPostStatus, { message: 'Status must be DRAFT or PUBLISHED' })
  status?: BlogPostStatus;
}
