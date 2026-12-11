import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateBy,
} from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { CabinClass } from '../../../common/enums/shared.enums';
import {
  MAX_AMOUNT_MINOR,
  MAX_PASSENGERS_PER_BOOKING,
} from '../../../config/business.constants';
import { FlightSearchSortBy, SortOrder } from '../flights.enums';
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

// FLT-15: applied to maxPriceMinor and only checked once both bounds are whole numbers, so a
// malformed bound reports its own error. The bounds are inclusive, so min == max is allowed.
const IsNotBelowMinPrice = () =>
  ValidateBy({
    name: 'isNotBelowMinPrice',
    validator: {
      validate: (value: unknown, args) => {
        const min = (args?.object as { minPriceMinor?: unknown } | undefined)
          ?.minPriceMinor;
        // A malformed bound arrives as NaN, which is still typeof 'number'.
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

// FLT-12(a): applied to returnDate and only checked once both dates are real dates, so a malformed
// date reports its own error. The same date is allowed (a same-day return); whether a return
// flight leaves after the outbound arrives is checked when the pair is booked (FLT-22).
const IsNotBeforeDepartureDate = () =>
  ValidateBy({
    name: 'isNotBeforeDepartureDate',
    validator: {
      validate: (value: unknown, args) => {
        const departureDate = (
          args?.object as { departureDate?: unknown } | undefined
        )?.departureDate;
        // YYYY-MM-DD strings compare in date order.
        return (
          !isCalendarDate(value) ||
          !isCalendarDate(departureDate) ||
          (value as string) >= (departureDate as string)
        );
      },
      defaultMessage: () => 'returnDate must be on or after departureDate',
    },
  });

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

  // FLT-12(a): a round trip. The return flights go from destinationAirportId back to
  // originAirportId on this date, a local date at the return's departure airport.
  @ApiPropertyOptional({
    example: '2026-12-08',
    description:
      'Return date for a round trip (YYYY-MM-DD): the local date at the arrival airport, where the return departs; on or after departureDate (FLT-12)',
  })
  @IsOptional()
  @Transform(trim)
  @ValidateBy({
    name: 'isCalendarDate',
    validator: {
      validate: isCalendarDate,
      defaultMessage: () =>
        'returnDate must be a real date in the format YYYY-MM-DD',
    },
  })
  @IsNotBeforeDepartureDate()
  returnDate?: string;

  // FLT-12(c): only flights with a cabin of this class that has enough seats (and, with a price
  // range, a fare inside it) match, and only that cabin is listed.
  @ApiPropertyOptional({
    enum: CabinClass,
    example: CabinClass.ECONOMY,
    description: 'Only list this cabin class (FLT-12)',
  })
  @IsOptional()
  @Transform(toUppercase)
  @IsEnum(CabinClass, {
    message: `cabinClass must be one of ${Object.values(CabinClass).join(', ')}`,
  })
  cabinClass?: CabinClass;

  @ApiProperty({
    minimum: 1,
    maximum: MAX_PASSENGERS_PER_BOOKING,
    example: 1,
    description: `Adults (12+); adults + children + infants at most ${MAX_PASSENGERS_PER_BOOKING}`,
  })
  @Type(() => Number)
  @IsInt({ message: 'adults must be a whole number' })
  @Min(1, { message: 'At least one adult is required' })
  @Max(MAX_PASSENGERS_PER_BOOKING)
  adults: number;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: MAX_PASSENGERS_PER_BOOKING,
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
    maximum: MAX_PASSENGERS_PER_BOOKING,
    default: 0,
    description: 'Infants (under 2, on a lap: no seat); no more than adults',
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

  // FLT-15: an inclusive price range on the per-person cabin fare (priceMinor, minor units of the
  // booking currency). A flight matches if one of its cabins with enough seats is in the range,
  // and only those cabins are listed. All the other search criteria still apply.
  @ApiPropertyOptional({
    minimum: 0,
    maximum: MAX_AMOUNT_MINOR,
    example: 10000,
    description:
      'Lowest per-person cabin fare to include, in minor units (inclusive) (FLT-15)',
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
    example: 50000,
    description:
      'Highest per-person cabin fare to include, in minor units (inclusive); not below minPriceMinor (FLT-15)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'maxPriceMinor must be a whole number' })
  @Min(0)
  @Max(MAX_AMOUNT_MINOR)
  @IsNotBelowMinPrice()
  maxPriceMinor?: number;

  @ApiPropertyOptional({
    enum: FlightSearchSortBy,
    default: FlightSearchSortBy.DEPARTURE_TIME,
    description:
      'PRICE: lowest listed per-person cabin fare; DURATION: arrival minus departure (UTC); DEPARTURE_TIME: departure instant (FLT-15)',
  })
  @IsOptional()
  @IsEnum(FlightSearchSortBy)
  sortBy: FlightSearchSortBy = FlightSearchSortBy.DEPARTURE_TIME;

  @ApiPropertyOptional({
    enum: SortOrder,
    default: SortOrder.ASC,
    description: 'Sort direction (FLT-15)',
  })
  @IsOptional()
  @IsEnum(SortOrder)
  sortOrder: SortOrder = SortOrder.ASC;
}
