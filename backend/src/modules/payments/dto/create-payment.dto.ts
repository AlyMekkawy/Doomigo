import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsMongoId } from 'class-validator';

import { BookingType } from '../payments.enums';

// PAY-01: which Pending Payment booking to pay. The amount is never sent: it is read from the
// booking (SCHEMA.md §7.3).
export class CreatePaymentDto {
  @ApiProperty({ enum: BookingType, example: BookingType.HOTEL })
  @IsEnum(BookingType, {
    message: `bookingType must be one of: ${Object.values(BookingType).join(', ')}`,
  })
  bookingType: BookingType;

  @ApiProperty({ description: 'The booking or reservation id' })
  @IsMongoId({ message: 'bookingId must be a valid id' })
  bookingId: string;
}
