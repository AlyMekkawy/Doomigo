import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsInt,
  IsMongoId,
  IsObject,
  Max,
  Min,
  ValidateBy,
  ValidateNested,
} from 'class-validator';

import { MAX_PASSENGERS_PER_BOOKING } from '../../../config/business.constants';
import { TripDirection, TripType } from '../flight-bookings.enums';

export class FlightHoldItemDto {
  @ApiProperty({ enum: TripDirection, example: TripDirection.OUTBOUND })
  @IsEnum(TripDirection, { message: 'direction must be OUTBOUND or RETURN' })
  direction: TripDirection;

  @ApiProperty({ example: '665f1c2e8b3a4d5e6f708192' })
  @IsMongoId({ message: 'flightId must be a valid id' })
  flightId: string;

  @ApiProperty({ example: '665f1c2e8b3a4d5e6f708193' })
  @IsMongoId({ message: 'cabinId must be a valid id' })
  cabinId: string;
}

// SCHEMA.md §5.2: adults ≥ 1, children and infants ≥ 0, at most MAX_PASSENGERS_PER_BOOKING
// in total and no more infants than adults (lap infants, VERIFY-10).
export class PassengerCountsDto {
  @ApiProperty({ minimum: 1, example: 2 })
  @IsInt({ message: 'adults must be a whole number' })
  @Min(1, { message: 'At least one adult is required' })
  @Max(MAX_PASSENGERS_PER_BOOKING)
  adults: number;

  @ApiProperty({ minimum: 0, example: 0 })
  @IsInt({ message: 'children must be a whole number' })
  @Min(0)
  @Max(MAX_PASSENGERS_PER_BOOKING)
  children: number;

  @ApiProperty({ minimum: 0, example: 0 })
  @IsInt({ message: 'infants must be a whole number' })
  @Min(0)
  @Max(MAX_PASSENGERS_PER_BOOKING)
  @ValidateBy({
    name: 'infantsWithinAdults',
    validator: {
      validate: (value: unknown, args) => {
        const adults = (args?.object as { adults?: unknown }).adults;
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
        const { adults, children, infants } = args?.object as Record<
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
  infants: number;
}

// The items a trip type needs: one OUTBOUND, or one OUTBOUND and one RETURN.
const EXPECTED_DIRECTIONS: Record<TripType, TripDirection[]> = {
  [TripType.ONE_WAY]: [TripDirection.OUTBOUND],
  [TripType.ROUND_TRIP]: [TripDirection.OUTBOUND, TripDirection.RETURN],
};

// FLT-22: POST /api/flight-bookings/hold. The seat count and cabin class are never sent:
// the server derives them from passengerCounts and the flight's cabin.
export class CreateFlightHoldDto {
  @ApiProperty({ enum: TripType, example: TripType.ONE_WAY })
  @IsEnum(TripType, { message: 'tripType must be ONE_WAY or ROUND_TRIP' })
  tripType: TripType;

  @ApiProperty({
    type: [FlightHoldItemDto],
    description:
      'ONE_WAY: one OUTBOUND item. ROUND_TRIP: one OUTBOUND and one RETURN item.',
  })
  @IsArray({ message: 'items must be a list' })
  @ValidateNested({ each: true })
  @Type(() => FlightHoldItemDto)
  @ValidateBy({
    name: 'itemsMatchTripType',
    validator: {
      validate: (value: unknown, args) => {
        const tripType = (args?.object as { tripType?: TripType }).tripType;
        const expected = tripType && EXPECTED_DIRECTIONS[tripType];
        if (!expected || !Array.isArray(value)) return true;
        const directions = (value as { direction?: unknown }[]).map(
          (item) => item?.direction,
        );
        return (
          directions.length === expected.length &&
          expected.every((direction) => directions.includes(direction))
        );
      },
      defaultMessage: () =>
        'ONE_WAY needs one OUTBOUND item; ROUND_TRIP needs one OUTBOUND and one RETURN item',
    },
  })
  items: FlightHoldItemDto[];

  @ApiProperty({ type: PassengerCountsDto })
  @IsObject({ message: 'passengerCounts is required' })
  @ValidateNested()
  @Type(() => PassengerCountsDto)
  passengerCounts: PassengerCountsDto;
}
