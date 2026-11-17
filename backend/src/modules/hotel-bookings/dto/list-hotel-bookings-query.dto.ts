import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { HotelBookingGroup } from '../hotel-bookings.enums';

// HTL-20: one group of the signed-in user's reservations, one page at a time (GEN-05).
export class ListHotelBookingsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: HotelBookingGroup,
    default: HotelBookingGroup.UPCOMING,
  })
  @IsOptional()
  @IsEnum(HotelBookingGroup)
  group: HotelBookingGroup = HotelBookingGroup.UPCOMING;
}
