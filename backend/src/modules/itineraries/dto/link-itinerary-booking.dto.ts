import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsMongoId } from 'class-validator';

import { LinkedBookingType } from '../itineraries.enums';

// ITN-27: link one of the caller's Confirmed or Completed bookings to the itinerary. The day is
// not sent: it is the itinerary day whose date matches the booking's.
export class LinkItineraryBookingDto {
  @ApiProperty({ enum: LinkedBookingType, example: LinkedBookingType.HOTEL })
  @IsEnum(LinkedBookingType, { message: 'bookingType must be FLIGHT or HOTEL' })
  bookingType: LinkedBookingType;

  @ApiProperty({
    example: '665f1c2e8b3a4d0012ab34cd',
    description: 'The flight booking or hotel reservation id',
  })
  @IsMongoId({ message: 'bookingId must be a booking id' })
  bookingId: string;
}
