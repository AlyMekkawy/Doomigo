import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { MAX_TAG_LENGTH } from '../../../config/business.constants';

// BLG-02 public post list: the shared page / limit (GEN-05: default 10) plus an optional tag filter.
export class ListPostsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description:
      'Only posts with this tag (case-insensitive). Blank is ignored.',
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
