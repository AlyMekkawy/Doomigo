import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsMongoId,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateBy,
  ValidateNested,
} from 'class-validator';

import { isCalendarDate } from '../../../common/schemas/schema.validators';
import {
  MAX_BAG_WEIGHT_KG,
  MAX_FREE_BAGS,
  MAX_PASSENGERS_PER_BOOKING,
  MAX_USER_NAME_LENGTH,
} from '../../../config/business.constants';
import {
  PassengerType,
  TripDirection,
  TripType,
} from '../flight-bookings.enums';

// FLT-19: a passport or ID number: letters, digits and hyphens.
export const DOCUMENT_NUMBER_REGEX = /^[A-Z0-9-]{4,20}$/;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const trimUpper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

// The segment directions a trip type needs: one OUTBOUND, or one OUTBOUND and one RETURN.
const EXPECTED_DIRECTIONS: Record<TripType, TripDirection[]> = {
  [TripType.ONE_WAY]: [TripDirection.OUTBOUND],
  [TripType.ROUND_TRIP]: [TripDirection.OUTBOUND, TripDirection.RETURN],
};

// The directions for a trip type, or undefined for anything that is not one. Object.hasOwn, so a
// value such as "constructor" or "toString" is never mistaken for a trip type.
export const expectedDirections = (
  tripType: unknown,
): TripDirection[] | undefined =>
  typeof tripType === 'string' && Object.hasOwn(EXPECTED_DIRECTIONS, tripType)
    ? EXPECTED_DIRECTIONS[tripType as TripType]
    : undefined;

// FLT-11 / FLT-12(a): the flight and cabin category chosen for one direction of the trip.
export class BookingSegmentDto {
  @ApiProperty({ enum: TripDirection, example: TripDirection.OUTBOUND })
  @IsEnum(TripDirection, { message: 'direction must be OUTBOUND or RETURN' })
  direction: TripDirection;

  @ApiProperty({ example: '672d2427a1b2c3d4e5f6a7b8' })
  @IsMongoId({ message: 'flightId must be a flight id' })
  flightId: string;

  @ApiProperty({ example: '672d2427a1b2c3d4e5f6a7b9' })
  @IsMongoId({ message: 'cabinId must be a cabin id' })
  cabinId: string;
}

// FLT-19: extra baggage for one passenger on one direction of the trip: how many bags and the
// weight of each. Limits that depend on the flight (the airline's maximum number of extra bags,
// FLT-08, and the cabin's maximum weight per bag, FLT-04) are checked by the service.
export class ExtraBagsDto {
  @ApiProperty({ enum: TripDirection, example: TripDirection.OUTBOUND })
  @IsEnum(TripDirection, { message: 'direction must be OUTBOUND or RETURN' })
  direction: TripDirection;

  @ApiProperty({ minimum: 1, maximum: MAX_FREE_BAGS, example: 1 })
  @IsInt({ message: 'count must be a whole number' })
  @Min(1, { message: 'count must be at least 1' })
  @Max(MAX_FREE_BAGS, { message: `count must be at most ${MAX_FREE_BAGS}` })
  count: number;

  @ApiProperty({
    minimum: 0.1,
    maximum: MAX_BAG_WEIGHT_KG,
    example: 23,
    description:
      "Weight of each extra bag in kg; at most the cabin's free-bag maximum",
  })
  @IsNumber(
    { allowNaN: false, allowInfinity: false },
    { message: 'weightKgPerBag must be a number' },
  )
  @Min(0.1, { message: 'weightKgPerBag must be greater than 0' })
  @Max(MAX_BAG_WEIGHT_KG, {
    message: `weightKgPerBag must be at most ${MAX_BAG_WEIGHT_KG}`,
  })
  weightKgPerBag: number;
}

// FLT-19: "each passenger's full name, date of birth and passport/ID number", plus the passenger
// type (FLT-12(b)), which the service checks against the date of birth.
export class BookingPassengerDto {
  @ApiProperty({
    example: 'Jane Traveler',
    minLength: 1,
    maxLength: MAX_USER_NAME_LENGTH,
    description: 'Trimmed',
  })
  @Transform(trim)
  @IsString({ message: 'fullName is required' })
  @IsNotEmpty({ message: 'fullName is required' })
  @MaxLength(MAX_USER_NAME_LENGTH, {
    message: `fullName must be at most ${MAX_USER_NAME_LENGTH} characters`,
  })
  fullName: string;

  @ApiProperty({
    example: '1990-05-17',
    description:
      'YYYY-MM-DD, a real date not in the future and not after the departure date',
  })
  @ValidateBy({
    name: 'isCalendarDate',
    validator: {
      validate: (value: unknown) =>
        typeof value === 'string' && isCalendarDate(value),
      defaultMessage: () =>
        'dateOfBirth must be a real date in YYYY-MM-DD format',
    },
  })
  dateOfBirth: string;

  @ApiProperty({
    example: 'A1234567',
    description:
      'Passport or ID number (4-20 letters, digits or hyphens; stored uppercase)',
  })
  @Transform(trimUpper)
  @IsString({ message: 'documentNumber is required' })
  @Matches(DOCUMENT_NUMBER_REGEX, {
    message: 'documentNumber must be 4 to 20 letters, digits or hyphens',
  })
  documentNumber: string;

  @ApiProperty({
    enum: PassengerType,
    example: PassengerType.ADULT,
    description:
      'ADULT (12+), CHILD (2-11) or INFANT (under 2) on the departure date',
  })
  @IsEnum(PassengerType, {
    message: 'passengerType must be ADULT, CHILD or INFANT',
  })
  passengerType: PassengerType;

  @ApiPropertyOptional({
    type: [ExtraBagsDto],
    default: [],
    maxItems: 2,
    description: 'At most one entry per direction of the trip',
  })
  @IsOptional()
  @IsArray({ message: 'extraBags must be a list' })
  @ArrayMaxSize(2, { message: 'extraBags has at most one entry per direction' })
  @ValidateNested({ each: true })
  @Type(() => ExtraBagsDto)
  extraBags?: ExtraBagsDto[];
}

// FLT-21 summary and FLT-22 booking take the same body: what the user chose (FLT-11 / FLT-12)
// and the passengers they entered (FLT-19). Prices are never sent; the server computes them.
export class FlightBookingRequestDto {
  @ApiProperty({ enum: TripType, example: TripType.ONE_WAY })
  @IsEnum(TripType, { message: 'tripType must be ONE_WAY or ROUND_TRIP' })
  tripType: TripType;

  @ApiProperty({
    type: [BookingSegmentDto],
    description:
      'ONE_WAY: one OUTBOUND segment. ROUND_TRIP: one OUTBOUND and one RETURN segment.',
  })
  @IsArray({ message: 'segments must be a list' })
  @ValidateNested({ each: true })
  @Type(() => BookingSegmentDto)
  @ValidateBy({
    name: 'segmentsMatchTripType',
    validator: {
      validate: (value: unknown, args) => {
        const expected = expectedDirections(
          (args?.object as { tripType?: unknown } | undefined)?.tripType,
        );
        // An invalid tripType is reported on tripType itself.
        if (!expected || !Array.isArray(value)) return true;
        const directions = value.map(
          (segment: { direction?: unknown } | null) => segment?.direction,
        );
        return (
          directions.length === expected.length &&
          expected.every((direction) => directions.includes(direction))
        );
      },
      defaultMessage: () =>
        'ONE_WAY needs one OUTBOUND segment; ROUND_TRIP needs one OUTBOUND and one RETURN segment',
    },
  })
  segments: BookingSegmentDto[];

  @ApiProperty({
    type: [BookingPassengerDto],
    minItems: 1,
    maxItems: MAX_PASSENGERS_PER_BOOKING,
    description: `1 to ${MAX_PASSENGERS_PER_BOOKING} passengers: at least one adult and no more infants than adults`,
  })
  @IsArray({ message: 'passengers must be a list' })
  @ArrayMinSize(1, { message: 'At least one passenger is required' })
  @ArrayMaxSize(MAX_PASSENGERS_PER_BOOKING, {
    message: `At most ${MAX_PASSENGERS_PER_BOOKING} passengers per booking`,
  })
  @ValidateNested({ each: true })
  @Type(() => BookingPassengerDto)
  passengers: BookingPassengerDto[];
}
