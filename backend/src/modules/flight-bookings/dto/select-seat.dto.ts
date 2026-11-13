import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsMongoId, IsString, Matches } from 'class-validator';

import { TripDirection } from '../flight-bookings.enums';
import { SEAT_LABEL_REGEX } from '../seat-map';

const trimUpper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

// FLT-28: PATCH /api/flight-bookings/:id/seat. One seat for one passenger on one flight of the
// booking. The cabin is the booking segment's, never sent by the client; whether the seat exists
// in that cabin (layout and capacity) is checked by the service.
export class SelectSeatDto {
  @ApiProperty({
    description:
      "The passenger's id (passengers[].id in GET /api/flight-bookings/:id/seats).",
    example: '672d2427a1b2c3d4e5f6a7c0',
  })
  @IsMongoId({ message: 'passengerId must be a passenger id' })
  passengerId: string;

  @ApiProperty({
    enum: TripDirection,
    example: TripDirection.OUTBOUND,
    description: 'Which flight of the booking (RETURN only on a round trip).',
  })
  @IsEnum(TripDirection, { message: 'direction must be OUTBOUND or RETURN' })
  direction: TripDirection;

  @ApiProperty({
    description:
      "Row number and seat letter (stored uppercase), within the cabin's seat map.",
    example: '14C',
  })
  @Transform(trimUpper)
  @IsString({ message: 'seat must be a string' })
  @Matches(SEAT_LABEL_REGEX, {
    message: 'seat must be a row number and a seat letter, e.g. 14C',
  })
  seat: string;
}
