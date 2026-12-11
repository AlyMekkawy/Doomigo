import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsMongoId,
  IsOptional,
  Max,
  Min,
} from 'class-validator';

import { MAX_AMOUNT_MINOR } from '../../../config/business.constants';
import { TripDirection } from '../flight-bookings.enums';

// FLT-27: GET /api/flight-bookings/:id/change-flight?direction=&flightId= (the quote).
export class ChangeFlightQueryDto {
  @ApiProperty({
    enum: TripDirection,
    example: TripDirection.OUTBOUND,
    description:
      'Which flight of the booking to change (RETURN only on a round trip).',
  })
  @IsEnum(TripDirection, { message: 'direction must be OUTBOUND or RETURN' })
  direction: TripDirection;

  @ApiProperty({
    description:
      'The new flight (same route and cabin class, any date or airline), e.g. from GET /api/flights/search',
    example: '672d2427a1b2c3d4e5f6a7b8',
  })
  @IsMongoId({ message: 'flightId must be a valid id' })
  flightId: string;
}

// FLT-27: PATCH /api/flight-bookings/:id/change-flight. The traveler confirms the difference they
// were shown by the quote, so a booking is never changed for an amount they did not see.
export class ChangeFlightDto extends ChangeFlightQueryDto {
  @ApiProperty({
    example: 4500,
    minimum: -MAX_AMOUNT_MINOR * 100,
    maximum: MAX_AMOUNT_MINOR * 100,
    description:
      'The differenceMinor shown by GET /api/flight-bookings/:id/change-flight (negative: a refund). If it no longer applies, nothing changes (409 PRICE_CHANGED).',
  })
  @IsInt({ message: 'expectedDifferenceMinor must be a whole number' })
  @Min(-MAX_AMOUNT_MINOR * 100)
  @Max(MAX_AMOUNT_MINOR * 100)
  expectedDifferenceMinor: number;

  @ApiPropertyOptional({
    example: true,
    description:
      "PAY-02: required (true) when the new flight is with another airline: the traveler accepts that airline's cancellation and baggage policies, shown by the quote.",
  })
  @IsOptional()
  @IsBoolean({ message: 'acceptPolicies must be true or false' })
  acceptPolicies?: boolean;
}
