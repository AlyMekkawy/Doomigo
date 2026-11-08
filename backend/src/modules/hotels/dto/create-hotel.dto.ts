import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsArray,
  IsInt,
  IsNotEmpty,
  IsString,
  Matches,
  Max,
  Min,
  ValidateBy,
  ValidateIf,
} from 'class-validator';

import {
  LOCAL_TIME_REGEX,
  isTimeZone,
} from '../../../common/schemas/schema.validators';
import { MAX_IMAGES_PER_ENTITY } from '../../../config/business.constants';

export const MIN_STAR_RATING = 1;
export const MAX_STAR_RATING = 5;

export const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const toNumber = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() !== '' ? Number(value) : value;

export const normalizeAmenities = ({ value }: { value: unknown }) => {
  const list = typeof value === 'string' ? [value] : value;
  if (!Array.isArray(list)) return list;

  const normalized = list.map((item: unknown) =>
    typeof item === 'string' ? item.trim().toLowerCase() : item,
  );
  return [...new Set(normalized)];
};

export const isProvided = (_object: object, value: unknown) =>
  value !== undefined;

export class CreateHotelDto {
  @ApiProperty({ example: 'Nile Palace' })
  @Transform(trim)
  @IsString({ message: 'Name must be a string' })
  @IsNotEmpty({ message: 'Name is required' })
  name: string;

  @ApiProperty({ example: '1 Corniche El Nil' })
  @Transform(trim)
  @IsString({ message: 'Address must be a string' })
  @IsNotEmpty({ message: 'Address is required' })
  address: string;

  @ApiProperty({
    example: 'cairo',
    description: 'Reference city id; the country is derived from the city',
  })
  @Transform(trim)
  @IsString({ message: 'City must be a string' })
  @IsNotEmpty({ message: 'City is required' })
  cityId: string;

  @ApiPropertyOptional({ example: 'A riverside hotel in central Cairo' })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'Description must be a string' })
  description?: string;

  @ApiPropertyOptional({
    example: 4,
    minimum: MIN_STAR_RATING,
    maximum: MAX_STAR_RATING,
    description: 'Star class',
  })
  @Transform(toNumber)
  @ValidateIf(isProvided)
  @IsInt({ message: 'Star rating must be an integer' })
  @Min(MIN_STAR_RATING, {
    message: `Star rating must be at least ${MIN_STAR_RATING}`,
  })
  @Max(MAX_STAR_RATING, {
    message: `Star rating must be at most ${MAX_STAR_RATING}`,
  })
  starRating?: number;

  @ApiPropertyOptional({
    type: [String],
    example: ['wifi', 'pool'],
    description: 'Trimmed, lowercased and de-duplicated',
  })
  @Transform(normalizeAmenities)
  @ValidateIf(isProvided)
  @IsArray({ message: 'Amenities must be a list' })
  @IsString({ each: true, message: 'Each amenity must be a string' })
  @IsNotEmpty({ each: true, message: 'Amenities cannot be blank' })
  amenities?: string[];

  @ApiProperty({ example: '14:00', description: 'Local time in HH:mm format' })
  @IsString({ message: 'Check-in time must be a string' })
  @Matches(LOCAL_TIME_REGEX, { message: 'Check-in time must be in HH:mm format' })
  checkInTime: string;

  @ApiProperty({ example: '12:00', description: 'Local time in HH:mm format' })
  @IsString({ message: 'Check-out time must be a string' })
  @Matches(LOCAL_TIME_REGEX, { message: 'Check-out time must be in HH:mm format' })
  checkOutTime: string;

  @ApiPropertyOptional({
    example: 'Africa/Cairo',
    description: "IANA time zone; defaults to the city's time zone",
  })
  @Transform(trim)
  @ValidateIf(isProvided)
  @ValidateBy({
    name: 'isTimeZone',
    validator: {
      validate: (value: unknown) =>
        typeof value === 'string' && isTimeZone(value),
      defaultMessage: () => 'Time zone must be a valid IANA time zone',
    },
  })
  timeZone?: string;
}

export class CreateHotelRequestBody extends CreateHotelDto {
  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'string', format: 'binary' },
    maxItems: MAX_IMAGES_PER_ENTITY,
    description: 'JPG or PNG files, at most 5 MB each (multipart/form-data only; GEN-08)',
  })
  photos?: unknown;
}
