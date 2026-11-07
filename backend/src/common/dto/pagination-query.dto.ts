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
// GEN-02: messages are written for display next to the field.
const LIMIT_RANGE_MESSAGE = `Limit must be between 1 and ${MAX_PAGE_LIMIT}`;

export class PaginationQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Page must be a whole number' })
  @Min(1, { message: 'Page must be at least 1' })
  page: number = 1;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_PAGE_LIMIT,
    default: DEFAULT_PAGE_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Limit must be a whole number' })
  @Min(1, { message: LIMIT_RANGE_MESSAGE })
  @Max(MAX_PAGE_LIMIT, { message: LIMIT_RANGE_MESSAGE })
  limit: number = DEFAULT_PAGE_LIMIT;
}

// Response shape of every paginated list endpoint.
export interface Paginated<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}
