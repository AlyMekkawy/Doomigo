import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

import {
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
} from '../../config/business.constants';

// Shared `page` / `limit` query parameters for list endpoints (SCHEMA.md §10.4).
// GEN-05: every endpoint that returns a list must extend this DTO (default page size 10)
// and return Paginated<T>, never a bare array.
export class PaginationQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_PAGE_LIMIT,
    default: DEFAULT_PAGE_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_LIMIT)
  limit: number = DEFAULT_PAGE_LIMIT;
}

// Response shape of every paginated list endpoint.
// GEN-04: no results (nothing yet, filters or search that match nothing, a page past the
// end) is still 200 with `items: []` and the real `total` (0 when nothing matches) —
// never 404, null or a bare array. The frontend shows its empty state from that.
export interface Paginated<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}
