import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';

// FLT-02 filters; values are normalised here, so the service uses them as they are. Paged like
// every list (GEN-05).
export class ListAirportsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description:
      'Search query to filter airports by IATA code or name (case-insensitive substring match)',
    example: 'cai',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({
    description:
      'Filter airports by exact 2-letter country code (e.g. EG, US, GB)',
    example: 'EG',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Matches(/^[A-Z]{2}$/, {
    message: 'countryCode must be a 2-letter country code',
  })
  countryCode?: string;

  @ApiPropertyOptional({
    description:
      'Filter airports by referenced city ID (e.g. cairo, london, new_york)',
    example: 'cairo',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsString()
  @MaxLength(100)
  cityId?: string;
}
