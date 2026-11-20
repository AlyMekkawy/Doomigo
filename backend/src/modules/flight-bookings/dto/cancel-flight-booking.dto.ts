import { ApiProperty } from '@nestjs/swagger';
import { Equals, IsInt, Min } from 'class-validator';

// FLT-26: "after viewing the refund amount ... and confirming". The traveler confirmed, and sends
// back the refund they were shown (GET /api/flight-bookings/:id/cancellation), so they are never
// cancelled for an amount they did not see.
export class CancelFlightBookingDto {
  @ApiProperty({
    enum: [true],
    example: true,
    description: 'The traveler confirmed the cancellation',
  })
  @Equals(true, { message: 'confirm must be true' })
  confirm: true;

  @ApiProperty({
    example: 15000,
    minimum: 0,
    description:
      'The refundMinor the traveler was shown by GET /api/flight-bookings/:id/cancellation; if it no longer applies, nothing is cancelled (409 REFUND_CHANGED)',
  })
  @IsInt()
  @Min(0)
  expectedRefundMinor: number;
}
