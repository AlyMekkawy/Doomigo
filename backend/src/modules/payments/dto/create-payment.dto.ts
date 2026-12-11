import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsMongoId } from 'class-validator';

import { BookingType } from '../payments.enums';

// PAY-01: POST /api/payments. The amount is never sent: it is the booking's own total, or for a
// FLT-27 flight change (FLIGHT_CHANGE, bookingId = the change id) the fare difference.
export class CreatePaymentDto {
  @ApiProperty({ enum: BookingType, example: BookingType.HOTEL })
  @IsEnum(BookingType, {
    message: 'bookingType must be FLIGHT, HOTEL or FLIGHT_CHANGE',
  })
  bookingType: BookingType;

  @ApiProperty({
    example: '6650f1c2a1b2c3d4e5f60718',
    description:
      'The Pending Payment booking or reservation id, or the pending flight change id (FLIGHT_CHANGE, FLT-27)',
  })
  @IsMongoId({ message: 'bookingId must be a valid id' })
  bookingId: string;
}
