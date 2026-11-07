import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { BookingStatus } from '../../../common/enums/shared.enums';
import { AdminBookingType } from '../administration.enums';
import { IsCalendarDate, IsNotBeforeFrom } from './date-range.validators';

// ACC-17: query for the admin booking list. `from` / `to` are inclusive UTC days
// matched against the booking date (createdAt).
export class ListAdminBookingsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: AdminBookingType })
  @IsOptional()
  @IsEnum(AdminBookingType)
  type?: AdminBookingType;

  @ApiPropertyOptional({
    enum: BookingStatus,
    description: 'COMPLETED applies to hotel bookings only.',
  })
  @IsOptional()
  @IsEnum(BookingStatus)
  status?: BookingStatus;

  @ApiPropertyOptional({
    format: 'date',
    example: '2026-10-01',
    description: 'Booked on or after this UTC day (YYYY-MM-DD).',
  })
  @IsOptional()
  @IsCalendarDate()
  from?: string;

  @ApiPropertyOptional({
    format: 'date',
    example: '2026-10-31',
    description: 'Booked on or before this UTC day (YYYY-MM-DD); not before `from`.',
  })
  @IsOptional()
  @IsCalendarDate()
  @IsNotBeforeFrom()
  to?: string;
}
