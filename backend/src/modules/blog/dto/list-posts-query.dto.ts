import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import {
  BLOG_PAGE_LIMIT,
  MAX_TAG_LENGTH,
} from '../../../config/business.constants';

// Public post list: optional tag filter on top of page and limit (GEN-05: at most 10 per page).
export class ListPostsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    minimum: 1,
    maximum: BLOG_PAGE_LIMIT,
    default: BLOG_PAGE_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(BLOG_PAGE_LIMIT)
  limit: number = BLOG_PAGE_LIMIT;

  @ApiPropertyOptional({
    description: 'Only posts with this tag (case-insensitive). Blank is ignored.',
    maxLength: MAX_TAG_LENGTH,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() || undefined : value,
  )
  @IsString()
  @MaxLength(MAX_TAG_LENGTH)
  tag?: string;
}
