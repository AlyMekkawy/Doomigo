import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateBy,
} from 'class-validator';

import { isCalendarDate } from '../../../common/schemas/schema.validators';
import {
  MAX_ITINERARY_COUNTRIES,
  MAX_ITINERARY_TITLE_LENGTH,
} from '../../../config/business.constants';

export const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// Country codes are compared against the reference ids, which are uppercase.
export const normalizeCountryIds = ({ value }: { value: unknown }) => {
  if (!Array.isArray(value)) return value;
  const codes = value.map((item: unknown) =>
    typeof item === 'string' ? item.trim().toUpperCase() : item,
  );
  return [...new Set(codes)];
};

export const isProvided = (_object: object, value: unknown) =>
  value !== undefined;

export const IsCalendarDate = () =>
  ValidateBy({
    name: 'isCalendarDate',
    validator: {
      validate: (value: unknown) =>
        typeof value === 'string' && isCalendarDate(value),
      defaultMessage: () => 'Start date must be a real date in YYYY-MM-DD format',
    },
  });

// ITN-01: an itinerary starts private, with no days.
export class CreateItineraryDto {
  @ApiProperty({ example: 'Cairo and Dubai', maxLength: MAX_ITINERARY_TITLE_LENGTH })
  @Transform(trim)
  @IsString({ message: 'Title is required' })
  @IsNotEmpty({ message: 'Title is required' })
  @MaxLength(MAX_ITINERARY_TITLE_LENGTH, {
    message: `Title must be at most ${MAX_ITINERARY_TITLE_LENGTH} characters`,
  })
  title: string;

  @ApiProperty({
    type: [String],
    example: ['EG', 'AE'],
    minItems: 1,
    maxItems: MAX_ITINERARY_COUNTRIES,
    description:
      'Country codes from the reference list (case-insensitive; duplicates are merged); 1 to 20',
  })
  @Transform(normalizeCountryIds)
  @IsArray({ message: 'Countries must be a list' })
  @ArrayNotEmpty({ message: 'Select at least one country' })
  @ArrayMaxSize(MAX_ITINERARY_COUNTRIES, {
    message: `Select at most ${MAX_ITINERARY_COUNTRIES} countries`,
  })
  @IsString({ each: true, message: 'Each country must be a country code' })
  @IsNotEmpty({ each: true, message: 'Country codes cannot be blank' })
  countryIds: string[];

  @ApiProperty({ example: '2026-12-01', format: 'date', description: 'Calendar date, YYYY-MM-DD' })
  @IsString({ message: 'Start date is required' })
  @IsCalendarDate()
  startDate: string;
}
