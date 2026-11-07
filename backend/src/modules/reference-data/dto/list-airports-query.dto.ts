import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ListAirportsQueryDto {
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
    description: 'Filter airports by exact 2-letter country code (e.g. EG, US, GB)',
    example: 'EG',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @MaxLength(10)
  countryCode?: string;

  @ApiPropertyOptional({
    description: 'Filter airports by referenced city ID (e.g. cairo, london, new_york)',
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
