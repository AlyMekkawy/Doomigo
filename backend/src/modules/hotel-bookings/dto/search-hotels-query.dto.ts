import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsInt,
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
  MAX_GUESTS_PER_SEARCH,
  MAX_ROOMS_PER_RESERVATION,
} from '../../../config/business.constants';
import { IsAfterCheckIn, IsCalendarDate } from './get-hotel-details-query.dto';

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
}
