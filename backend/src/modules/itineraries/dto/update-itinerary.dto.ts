import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';

import {
  MAX_ITINERARY_COUNTRIES,
  MAX_ITINERARY_TITLE_LENGTH,
} from '../../../config/business.constants';
import {
  IsCalendarDate,
  isProvided,
  normalizeCountryIds,
  trim,
} from './create-itinerary.dto';

// ITN-01: edits the title, countries or start date. Only the fields sent change.
export class UpdateItineraryDto {
  @ApiPropertyOptional({ example: 'Cairo and Dubai', maxLength: MAX_ITINERARY_TITLE_LENGTH })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'Title must be a string' })
  @IsNotEmpty({ message: 'Title cannot be blank' })
  @MaxLength(MAX_ITINERARY_TITLE_LENGTH, {
    message: `Title must be at most ${MAX_ITINERARY_TITLE_LENGTH} characters`,
  })
  title?: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['EG'],
    description: 'Country codes from the reference list; at least one',
  })
  @Transform(normalizeCountryIds)
  @ValidateIf(isProvided)
  @IsArray({ message: 'Countries must be a list' })
  @ArrayNotEmpty({ message: 'Select at least one country' })
  @ArrayMaxSize(MAX_ITINERARY_COUNTRIES, {
    message: `Select at most ${MAX_ITINERARY_COUNTRIES} countries`,
  })
  @IsString({ each: true, message: 'Each country must be a country code' })
  @IsNotEmpty({ each: true, message: 'Country codes cannot be blank' })
  countryIds?: string[];

  @ApiPropertyOptional({ example: '2026-12-01', description: 'Calendar date, YYYY-MM-DD' })
  @ValidateIf(isProvided)
  @IsString({ message: 'Start date must be a string' })
  @IsCalendarDate()
  startDate?: string;
}
