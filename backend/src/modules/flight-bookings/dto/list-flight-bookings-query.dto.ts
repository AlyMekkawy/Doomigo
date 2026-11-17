import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { FlightBookingGroup } from '../flight-bookings.enums';

// FLT-25: one group of the signed-in user's flight bookings, one page at a time (GEN-05).
export class ListFlightBookingsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: FlightBookingGroup,
    default: FlightBookingGroup.UPCOMING,
  })
  @IsOptional()
  @IsEnum(FlightBookingGroup)
  group: FlightBookingGroup = FlightBookingGroup.UPCOMING;
}
