import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';

// ACC-15: filters for the admin providers list, paged (GEN-05).
export class ListProvidersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: ['airline', 'hotel'] })
  @IsOptional()
  @IsIn(['airline', 'hotel'])
  type?: 'airline' | 'hotel';

  @ApiPropertyOptional({ enum: ['ACTIVE', 'INACTIVE'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE'])
  status?: 'ACTIVE' | 'INACTIVE';

  @ApiPropertyOptional({
    description: 'Search by name (case-insensitive substring). Blank is ignored.',
    example: 'nile',
    maxLength: 100,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  q?: string;
}
