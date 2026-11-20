import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import {
  MAX_POST_SEARCH_LENGTH,
  MAX_TAG_LENGTH,
} from '../../../config/business.constants';

// BLG-02 public post list: the shared page / limit (GEN-05: default 10) plus an optional tag filter.
// BLG-09: an optional keyword turns it into a search.
export class ListPostsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description:
      'BLG-09 search: a keyword matched literally and case-insensitively in the title, the tags or the author name (not the body). Results are then ordered by likes + comments, newest first on a tie. Blank is ignored.',
    maxLength: MAX_POST_SEARCH_LENGTH,
    example: 'cairo',
  })
  @IsOptional()
  // Trimmed; blank counts as not sent. Non-strings (a repeated parameter arrives as an array)
  // are left for @IsString to reject.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(MAX_POST_SEARCH_LENGTH)
  q?: string;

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
