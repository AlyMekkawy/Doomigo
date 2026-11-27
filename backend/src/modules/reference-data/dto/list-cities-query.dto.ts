import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';

// ITN-01 / HTL-11: filters for the city picker; normalised here so the service uses them as they are.
export class ListCitiesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Search cities by name (case-insensitive substring)',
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
    description: 'Only cities in this 2-letter country code (e.g. EG)',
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
}
