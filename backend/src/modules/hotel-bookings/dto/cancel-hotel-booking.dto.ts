import { ApiProperty } from '@nestjs/swagger';
import { Equals, IsInt, Min } from 'class-validator';

// HTL-21: "after viewing the refund computed from the hotel's tiers". The guest confirmed, and
// sends back the refund they were shown (GET /api/hotel-bookings/:id/cancellation), so they are
// never cancelled for an amount they did not see.
export class CancelHotelBookingDto {
  @ApiProperty({
    enum: [true],
    example: true,
    description: 'The guest confirmed the cancellation',
  })
  @Equals(true, { message: 'confirm must be true' })
  confirm: true;

  @ApiProperty({
    example: 15000,
    minimum: 0,
    description:
      'The refundMinor the guest was shown by GET /api/hotel-bookings/:id/cancellation; if it no longer applies, nothing is cancelled (409 REFUND_CHANGED)',
  })
  @IsInt()
  @Min(0)
  expectedRefundMinor: number;
}
