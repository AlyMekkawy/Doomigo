import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsMongoId } from 'class-validator';

import { BookingType } from '../payments.enums';

// PAY-01: POST /api/payments. The amount is never sent: it is the booking's own total.
export class CreatePaymentDto {
  @ApiProperty({ enum: BookingType, example: BookingType.HOTEL })
  @IsEnum(BookingType, { message: 'bookingType must be FLIGHT or HOTEL' })
  bookingType: BookingType;

  @ApiProperty({ description: 'The Pending Payment booking or reservation id' })
  @IsMongoId({ message: 'bookingId must be a valid id' })
  bookingId: string;
}
