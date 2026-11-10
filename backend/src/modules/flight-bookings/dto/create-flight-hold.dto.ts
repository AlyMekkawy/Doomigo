import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDefined,
  IsEnum,
  IsInt,
  IsMongoId,
  Min,
  ValidateBy,
  ValidateNested,
  ValidationArguments,
} from 'class-validator';

import { MAX_PASSENGERS_PER_BOOKING } from '../../../config/business.constants';
import { TripDirection, TripType } from '../flight-bookings.enums';

// FLT-22: the flight and cabin chosen in search (FLT-11) for one direction of the trip.
export class FlightHoldItemDto {
  @ApiProperty({ enum: TripDirection, example: TripDirection.OUTBOUND })
  @IsEnum(TripDirection, { message: 'direction must be OUTBOUND or RETURN' })
  direction: TripDirection;

  @ApiProperty({ example: '672d2427a1b2c3d4e5f6a7b8' })
  @IsMongoId({ message: 'flightId must be a flight id' })
  flightId: string;

  @ApiProperty({
    example: '672d2427a1b2c3d4e5f6a7b9',
    description: 'Id of the chosen cabin category on that flight (cabins[].id)',
  })
  @IsMongoId({ message: 'cabinId must be a cabin id' })
  cabinId: string;
}

// FLT-12: at least one adult, no more infants than adults, at most MAX_PASSENGERS_PER_BOOKING in
// total. The same rules as PassengerCountsSchema, so a bad mix is a 400, never a 500.
export class PassengerCountsDto {
  @ApiProperty({ example: 2, minimum: 1 })
  @IsInt({ message: 'adults must be a whole number' })
  @Min(1, { message: 'At least one adult is required' })
  @ValidateBy({
    name: 'maxPassengers',
    validator: {
      validate: (_value: unknown, args: ValidationArguments) => {
        const counts = args.object as Partial<PassengerCountsDto>;
        const total = [counts.adults, counts.children, counts.infants]
          .map((count) => (Number.isInteger(count) ? (count as number) : 0))
          .reduce((sum, count) => sum + count, 0);
        return total <= MAX_PASSENGERS_PER_BOOKING;
      },
      defaultMessage: () =>
        `At most ${MAX_PASSENGERS_PER_BOOKING} passengers per booking`,
    },
  })
  adults: number;

  @ApiProperty({ example: 1, minimum: 0, description: 'Aged 2-11' })
  @IsInt({ message: 'children must be a whole number' })
  @Min(0, { message: 'children cannot be negative' })
  children: number;

  @ApiProperty({
    example: 0,
    minimum: 0,
    description: 'Under 2; an infant takes no seat',
  })
  @IsInt({ message: 'infants must be a whole number' })
  @Min(0, { message: 'infants cannot be negative' })
  @ValidateBy({
    name: 'infantsNotAboveAdults',
    validator: {
      validate: (value: unknown, args: ValidationArguments) => {
        const { adults } = args.object as Partial<PassengerCountsDto>;
        return (
          !Number.isInteger(value) ||
          !Number.isInteger(adults) ||
          (value as number) <= (adults as number)
        );
      },
      defaultMessage: () => 'There cannot be more infants than adults',
    },
  })
  infants: number;
}

// ONE_WAY: exactly one OUTBOUND item. ROUND_TRIP: one OUTBOUND and one RETURN item.
const itemsMatchTripType = (value: unknown, args: ValidationArguments) => {
  const { tripType } = args.object as Partial<CreateFlightHoldDto>;
  if (!Array.isArray(value)) return true; // reported by IsArray
  const directions = (value as Partial<FlightHoldItemDto>[]).map(
    (item) => item?.direction,
  );
  const count = (direction: TripDirection) =>
    directions.filter((d) => d === direction).length;
  if (tripType === TripType.ONE_WAY) {
    return directions.length === 1 && count(TripDirection.OUTBOUND) === 1;
  }
  if (tripType === TripType.ROUND_TRIP) {
    return (
      directions.length === 2 &&
      count(TripDirection.OUTBOUND) === 1 &&
      count(TripDirection.RETURN) === 1
    );
  }
  return true; // reported on tripType
};

// FLT-22: the user proceeds to payment with the chosen flight(s), cabin(s) and passenger mix.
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
  @ArrayMinSize(1, { message: 'items must contain at least one flight' })
  @ArrayMaxSize(2, { message: 'items can contain at most two flights' })
  @ValidateBy({
    name: 'itemsMatchTripType',
    validator: {
      validate: itemsMatchTripType,
      defaultMessage: () =>
        'ONE_WAY needs one OUTBOUND item; ROUND_TRIP needs one OUTBOUND and one RETURN item',
    },
  })
  @ValidateNested({ each: true })
  @Type(() => FlightHoldItemDto)
  items: FlightHoldItemDto[];

  @ApiProperty({ type: PassengerCountsDto })
  @IsDefined({ message: 'passengerCounts is required' })
  @ValidateNested()
  @Type(() => PassengerCountsDto)
  passengerCounts: PassengerCountsDto;
}
