import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateBy,
  ValidateIf,
} from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import {
  MAX_AMOUNT_MINOR,
  MAX_GUESTS_PER_SEARCH,
  MAX_ROOMS_PER_RESERVATION,
} from '../../../config/business.constants';
import { SortOrder } from '../../flights/flights.enums';
import { HotelSearchSortBy } from '../../hotels/hotels.enums';
import { IsAfterCheckIn, IsCalendarDate } from './get-hotel-details-query.dto';

// HTL-12 / HTL-23: ratings are 1-5.
const MIN_RATING = 1;
const MAX_RATING = 5;

// HTL-12: inclusive bounds, so min == max is allowed. Applied to maxPriceMinor and only checked
// once both bounds are whole numbers, so a malformed bound reports its own error (as FLT-15).
const IsNotBelowMinPrice = () =>
  ValidateBy({
    name: 'isNotBelowMinPrice',
    validator: {
      validate: (value: unknown, args) => {
        const min = (args?.object as { minPriceMinor?: unknown } | undefined)
          ?.minPriceMinor;
        return (
          !Number.isInteger(value) ||
          !Number.isInteger(min) ||
          (value as number) >= (min as number)
        );
      },
      defaultMessage: () =>
        'maxPriceMinor must be greater than or equal to minPriceMinor',
    },
  });

const trimmed =
  (normalize: (text: string) => string) =>
  ({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalize(value.trim()) : value;

// HTL-11: "by city or country": exactly one of the two.
const IsOneLocation = () =>
  ValidateBy({
    name: 'isOneLocation',
    validator: {
      validate: (_value: unknown, args) => {
        const query = args?.object as SearchHotelsQueryDto | undefined;
        return (
          (query?.cityId !== undefined) !== (query?.countryCode !== undefined)
        );
      },
      defaultMessage: () => 'Send exactly one of cityId or countryCode',
    },
  });

// HTL-11: each searched room holds at least one guest.
const IsNotAboveGuests = () =>
  ValidateBy({
    name: 'isNotAboveGuests',
    validator: {
      validate: (value: unknown, args) => {
        const guests = (args?.object as { guests?: unknown } | undefined)
          ?.guests;
        // A malformed or out-of-range guests count reports its own error only.
        return (
          !Number.isInteger(value) ||
          !Number.isInteger(guests) ||
          (guests as number) < 1 ||
          (value as number) <= (guests as number)
        );
      },
      defaultMessage: () => 'rooms must not be more than guests',
    },
  });

// HTL-11: GET /api/hotels/search.
export class SearchHotelsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    example: 'cairo',
    description:
      'City id from the reference data (GEN-12). Send exactly one of cityId or countryCode.',
  })
  @ValidateIf(
    (query: SearchHotelsQueryDto) =>
      query.cityId !== undefined || query.countryCode === undefined,
  )
  @Transform(trimmed((text) => text.toLowerCase()))
  @IsOneLocation()
  @IsString({ message: 'cityId must be a string' })
  cityId?: string;

  @ApiPropertyOptional({
    example: 'EG',
    description:
      'ISO 3166-1 alpha-2 country code from the reference data (GEN-12). Send exactly one of cityId or countryCode.',
  })
  @IsOptional()
  @Transform(trimmed((text) => text.toUpperCase()))
  @IsString({ message: 'countryCode must be a string' })
  @Matches(/^[A-Z]{2}$/, {
    message: 'countryCode must be a 2-letter country code',
  })
  countryCode?: string;

  @ApiProperty({
    format: 'date',
    example: '2026-12-01',
    description:
      "First night of the stay (YYYY-MM-DD), not in the past in the hotel's time zone.",
  })
  @IsCalendarDate()
  checkInDate: string;

  @ApiProperty({
    format: 'date',
    example: '2026-12-03',
    description:
      'Departure date (YYYY-MM-DD), after checkInDate; that night is not part of the stay.',
  })
  @IsCalendarDate()
  @IsAfterCheckIn()
  checkOutDate: string;

  @ApiProperty({ minimum: 1, maximum: MAX_GUESTS_PER_SEARCH, example: 2 })
  @Type(() => Number)
  @IsInt({ message: 'guests must be a whole number' })
  @Min(1, { message: 'guests must be at least 1' })
  @Max(MAX_GUESTS_PER_SEARCH)
  guests: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_ROOMS_PER_RESERVATION,
    default: 1,
    description: 'Rooms needed (not more than guests).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'rooms must be a whole number' })
  @Min(1, { message: 'rooms must be at least 1' })
  @Max(MAX_ROOMS_PER_RESERVATION)
  @IsNotAboveGuests()
  rooms: number = 1;

  // HTL-12: "an inclusive minimum and maximum price per night (price of the cheapest qualifying
  // room)": the lowest current nightly price among the hotel's rooms free for the whole stay
  // (minor units of the platform currency, PAY-04). Either bound may be sent alone.
  @ApiPropertyOptional({
    minimum: 0,
    maximum: MAX_AMOUNT_MINOR,
    example: 5000,
    description:
      "Lowest price per night to include, in minor units (inclusive): the price per night of the hotel's cheapest room free for the whole stay (HTL-12)",
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'minPriceMinor must be a whole number' })
  @Min(0)
  @Max(MAX_AMOUNT_MINOR)
  minPriceMinor?: number;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: MAX_AMOUNT_MINOR,
    example: 20000,
    description:
      'Highest price per night to include, in minor units (inclusive); not below minPriceMinor (HTL-12)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'maxPriceMinor must be a whole number' })
  @Min(0)
  @Max(MAX_AMOUNT_MINOR)
  @IsNotBelowMinPrice()
  maxPriceMinor?: number;

  // HTL-12: "minimum average rating (1-5; unrated hotels are excluded when a rating filter is
  // set)". Ratings are averaged to one decimal, so e.g. 4.5 is a valid minimum.
  @ApiPropertyOptional({
    minimum: MIN_RATING,
    maximum: MAX_RATING,
    example: 4,
    description:
      'Lowest average rating to include (1-5, inclusive). Hotels without ratings are left out when set (HTL-12)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber(
    { allowNaN: false, allowInfinity: false },
    { message: 'minRating must be a number' },
  )
  @Min(MIN_RATING, { message: `minRating must be at least ${MIN_RATING}` })
  @Max(MAX_RATING, { message: `minRating must be at most ${MAX_RATING}` })
  minRating?: number;

  @ApiPropertyOptional({
    enum: HotelSearchSortBy,
    default: HotelSearchSortBy.NAME,
    description:
      'NAME: hotel name; PRICE: price per night of the cheapest room free for the stay; RATING: average rating, unrated hotels counting as 0 (HTL-12)',
  })
  @IsOptional()
  @IsEnum(HotelSearchSortBy, {
    message: `sortBy must be one of: ${Object.values(HotelSearchSortBy).join(', ')}`,
  })
  sortBy: HotelSearchSortBy = HotelSearchSortBy.NAME;

  @ApiPropertyOptional({
    enum: SortOrder,
    default: SortOrder.ASC,
    description: 'Sort direction; ties go by name (HTL-12)',
  })
  @IsOptional()
  @IsEnum(SortOrder, {
    message: `sortOrder must be one of: ${Object.values(SortOrder).join(', ')}`,
  })
  sortOrder: SortOrder = SortOrder.ASC;
}
