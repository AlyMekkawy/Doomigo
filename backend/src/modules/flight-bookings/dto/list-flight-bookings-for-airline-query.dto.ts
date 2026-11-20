import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { BookingStatus } from '../../../common/enums/shared.enums';

// FLT-29: the bookings an airline sees on its flight: "status: Confirmed or Cancelled", plus
// Completed (a Confirmed booking once flown) so a flown flight still lists them. A Pending
// Payment hold and an Expired one never are.
export const AIRLINE_VISIBLE_STATUSES = [
  BookingStatus.CONFIRMED,
  BookingStatus.COMPLETED,
  BookingStatus.CANCELLED,
] as const;

export type AirlineVisibleStatus = (typeof AIRLINE_VISIBLE_STATUSES)[number];

// FLT-29: one page of a flight's bookings (GEN-05), optionally one status.
export class ListFlightBookingsForAirlineQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: AIRLINE_VISIBLE_STATUSES,
    description: 'Only this status; by default all three.',
  })
  @IsOptional()
  @IsIn(AIRLINE_VISIBLE_STATUSES)
  status?: AirlineVisibleStatus;
}
