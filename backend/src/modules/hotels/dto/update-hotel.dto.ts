import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsArray,
  IsInt,
  IsMongoId,
  IsNotEmpty,
  IsString,
  Max,
  Min,
  ValidateBy,
  ValidateIf,
} from 'class-validator';

import { isTimeZone } from '../../../common/schemas/schema.validators';
import { MAX_IMAGES_PER_ENTITY } from '../../../config/business.constants';
import {
  MAX_STAR_RATING,
  MIN_STAR_RATING,
  isProvided,
  normalizeAmenities,
  toNumber,
  trim,
} from './create-hotel.dto';

const toList = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? [value] : value;

export class UpdateHotelDto {
  @ApiPropertyOptional({ example: 'Nile Palace' })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'Name must be a string' })
  @IsNotEmpty({ message: 'Name cannot be blank' })
  name?: string;

  @ApiPropertyOptional({ example: '1 Corniche El Nil' })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'Address must be a string' })
  @IsNotEmpty({ message: 'Address cannot be blank' })
  address?: string;

  @ApiPropertyOptional({
    example: 'paris',
    description:
      "Reference city id. The country follows the city, and the time zone becomes the city's unless timeZone is sent.",
  })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'City must be a string' })
  @IsNotEmpty({ message: 'City cannot be blank' })
  cityId?: string;

  @ApiPropertyOptional({
    example: 'Europe/Paris',
    description:
      'IANA time zone, only allowed together with cityId; needed when the city has no time zone',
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

  @ApiPropertyOptional({
    example: 'A riverside hotel in central Cairo',
    description: 'An empty string clears it',
  })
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
    description:
      'Replaces the whole list; trimmed, lowercased and de-duplicated. An empty list clears it.',
  })
  @Transform(normalizeAmenities)
  @ValidateIf(isProvided)
  @IsArray({ message: 'Amenities must be a list' })
  @IsString({ each: true, message: 'Each amenity must be a string' })
  @IsNotEmpty({ each: true, message: 'Amenities cannot be blank' })
  amenities?: string[];

  @ApiPropertyOptional({
    type: [String],
    description: "Ids of this hotel's photos to delete, including their files",
  })
  @Transform(toList)
  @ValidateIf(isProvided)
  @IsArray({ message: 'Photos to remove must be a list' })
  @IsMongoId({ each: true, message: 'Each photo id must be valid' })
  removePhotoIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    description:
      "Ids of the hotel's remaining photos (its current photos minus removePhotoIds), each exactly once, in the order to show them; anything else is a 400. The first is the cover shown in search. New photos go after them.",
  })
  @Transform(toList)
  @ValidateIf(isProvided)
  @IsArray({ message: 'Photo order must be a list' })
  @IsMongoId({ each: true, message: 'Each photo id must be valid' })
  photoOrder?: string[];
}

export class UpdateHotelRequestBody extends UpdateHotelDto {
  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'string', format: 'binary' },
    maxItems: MAX_IMAGES_PER_ENTITY,
    description:
      'JPG or PNG files to add, at most 5 MB each (multipart/form-data only); the hotel can hold at most this many in total',
  })
  photos?: unknown;
}
