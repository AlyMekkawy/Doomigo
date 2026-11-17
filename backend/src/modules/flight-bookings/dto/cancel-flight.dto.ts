import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { Equals, IsOptional, IsString, MaxLength } from 'class-validator';

export const MAX_FLIGHT_CANCELLATION_REASON_LENGTH = 500;

// FLT-06: "cancel a Scheduled flight after confirmation". The moderator confirmed the
// cancellation (the UI's confirm dialog); anything else is a 400.
export class CancelFlightDto {
  @ApiProperty({
    enum: [true],
    example: true,
    description:
      'The moderator confirmed: cancelling cancels every Confirmed booking with a 100% refund',
  })
  @Equals(true, { message: 'confirm must be true' })
  confirm: true;

  @ApiPropertyOptional({
    example: 'Aircraft unavailable',
    maxLength: MAX_FLIGHT_CANCELLATION_REASON_LENGTH,
    description:
      'Stored on the flight and shown to the passengers. Trimmed; blank is ignored.',
  })
  @IsOptional()
  // Trimmed; blank counts as not sent. Non-strings are left for @IsString to reject.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(MAX_FLIGHT_CANCELLATION_REASON_LENGTH)
  reason?: string;
}
