import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateBy,
} from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { MAX_ITINERARY_DAYS } from '../../../config/business.constants';

export const MAX_SEARCH_KEYWORD_LENGTH = 100;

// Trimmed; a blank value counts as not sent. Non-strings (e.g. a repeated parameter,
// which arrives as an array) are left for @IsString to reject.
const trimToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

const trimUpperToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() || undefined : value;

// Applied to maxDays: only checked once both bounds are whole numbers.
const IsNotBelowMinDays = () =>
  ValidateBy({
    name: 'isNotBelowMinDays',
    validator: {
      validate: (value: unknown, args) => {
        const minDays = (args?.object as { minDays?: unknown } | undefined)
          ?.minDays;
        if (!Number.isInteger(value) || !Number.isInteger(minDays)) return true;
        return (value as number) >= (minDays as number);
      },
      defaultMessage: () => 'maxDays must be greater than or equal to minDays',
    },
  });

// ITN-20 / ITN-21: query for the public itinerary search. All filters are optional
// and combined with AND.
export class SearchPublicItinerariesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    maxLength: MAX_SEARCH_KEYWORD_LENGTH,
    example: 'cairo',
    description:
      'Keyword matched in the title, a country name or a city name; case-insensitive, as literal text.',
  })
  @IsOptional()
  @Transform(trimToUndefined)
  @IsString()
  @MaxLength(MAX_SEARCH_KEYWORD_LENGTH)
  q?: string;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_ITINERARY_DAYS,
    description: 'At least this many days.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_ITINERARY_DAYS)
  minDays?: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_ITINERARY_DAYS,
    description: 'At most this many days; not below minDays.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_ITINERARY_DAYS)
  @IsNotBelowMinDays()
  maxDays?: number;

  @ApiPropertyOptional({
    example: 'EG',
    description:
      'Country code (case-insensitive); the itinerary must include it.',
  })
  @IsOptional()
  @Transform(trimUpperToUndefined)
  @IsString()
  @Matches(/^[A-Z]{2}$/, {
    message: 'countryId must be a two-letter country code',
  })
  countryId?: string;

  @ApiPropertyOptional({
    example: 'cairo',
    description: 'City id; the itinerary must have a day in that city.',
  })
  @IsOptional()
  @Transform(trimToUndefined)
  @IsString()
  @MaxLength(100)
  cityId?: string;
}
