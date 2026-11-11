import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsString,
  Matches,
  Max,
  Min,
  ValidateBy,
} from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { MAX_PASSENGERS_PER_BOOKING } from '../../../config/business.constants';
import { toUppercase, trim } from './create-airline.dto';

const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

// A YYYY-MM-DD string naming a day that exists (2027-02-29 and 2026-04-31 do not).
export const isCalendarDate = (value: unknown): boolean => {
  const match = typeof value === 'string' ? LOCAL_DATE.exec(value) : null;
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
};

// FLT-11: GET /api/flights/search. The passenger counts follow the same rules as the hold
// request (FLT-22, PassengerCountsDto), so the user can hold a result with the same counts.
export class SearchFlightsQueryDto extends PaginationQueryDto {
  @ApiProperty({
    example: 'CAI',
    description: 'Departure airport IATA code (FLT-02 list)',
  })
  @Transform(toUppercase)
  @IsString({ message: 'originAirportId must be a string' })
  @Matches(/^[A-Z]{3}$/, {
    message: 'originAirportId must be a 3-letter IATA code',
  })
  originAirportId: string;

  @ApiProperty({
    example: 'DXB',
    description: 'Arrival airport IATA code (FLT-02 list)',
  })
  @Transform(toUppercase)
  @IsString({ message: 'destinationAirportId must be a string' })
  @Matches(/^[A-Z]{3}$/, {
    message: 'destinationAirportId must be a 3-letter IATA code',
  })
  destinationAirportId: string;

  @ApiProperty({
    example: '2026-12-01',
    description:
      'Departure date (YYYY-MM-DD): the local date at the departure airport',
  })
  @Transform(trim)
  @ValidateBy({
    name: 'isCalendarDate',
    validator: {
      validate: isCalendarDate,
      defaultMessage: () =>
        'departureDate must be a real date in the format YYYY-MM-DD',
    },
  })
  departureDate: string;

  @ApiProperty({ minimum: 1, example: 1, description: 'Adults (12+)' })
  @Type(() => Number)
  @IsInt({ message: 'adults must be a whole number' })
  @Min(1, { message: 'At least one adult is required' })
  @Max(MAX_PASSENGERS_PER_BOOKING)
  adults: number;

  @ApiPropertyOptional({
    minimum: 0,
    default: 0,
    description: 'Children (2-11)',
  })
  @Type(() => Number)
  @IsInt({ message: 'children must be a whole number' })
  @Min(0)
  @Max(MAX_PASSENGERS_PER_BOOKING)
  children: number = 0;

  @ApiPropertyOptional({
    minimum: 0,
    default: 0,
    description: 'Infants (under 2); no more than adults',
  })
  @Type(() => Number)
  @IsInt({ message: 'infants must be a whole number' })
  @Min(0)
  @Max(MAX_PASSENGERS_PER_BOOKING)
  @ValidateBy({
    name: 'infantsWithinAdults',
    validator: {
      validate: (value: unknown, args) => {
        const { adults } = (args?.object ?? {}) as { adults?: unknown };
        return (
          typeof value !== 'number' ||
          typeof adults !== 'number' ||
          value <= adults
        );
      },
      defaultMessage: () => 'infants must not exceed adults',
    },
  })
  @ValidateBy({
    name: 'passengerTotal',
    validator: {
      validate: (_value: unknown, args) => {
        const { adults, children, infants } = (args?.object ?? {}) as Record<
          string,
          unknown
        >;
        const counts = [adults, children, infants];
        return (
          !counts.every((count) => typeof count === 'number') ||
          (counts as number[]).reduce((sum, count) => sum + count, 0) <=
            MAX_PASSENGERS_PER_BOOKING
        );
      },
      defaultMessage: () =>
        `At most ${MAX_PASSENGERS_PER_BOOKING} passengers per booking`,
    },
  })
  infants: number = 0;
}
