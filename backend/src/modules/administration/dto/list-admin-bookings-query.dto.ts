import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, ValidateBy } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { BookingStatus } from '../../../common/enums/shared.enums';
import { isCalendarDate } from '../../../common/schemas/schema.validators';
import { mustBeOneOf } from '../../../common/validation/validation-errors';
import { AdminBookingType } from '../administration.enums';

const IsCalendarDate = () =>
  ValidateBy({
    name: 'isCalendarDate',
    validator: {
      validate: (value: unknown) =>
        typeof value === 'string' && isCalendarDate(value),
      defaultMessage: (args) =>
        `${args?.property ?? 'value'} must be a real date in YYYY-MM-DD format`,
    },
  });

// Applied to `to`: only checked once both bounds are valid dates.
const IsNotBeforeFrom = () =>
  ValidateBy({
    name: 'isNotBeforeFrom',
    validator: {
      validate: (value: unknown, args) => {
        const from = (args?.object as { from?: unknown } | undefined)?.from;
        if (typeof value !== 'string' || typeof from !== 'string') return true;
        if (!isCalendarDate(value) || !isCalendarDate(from)) return true;
        return value >= from;
      },
      defaultMessage: () => 'to must be on or after from',
    },
  });

// ACC-17: query for the admin booking list. `from` / `to` are inclusive UTC days
// matched against the booking date (createdAt).
export class ListAdminBookingsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: AdminBookingType })
  @IsOptional()
  @IsEnum(AdminBookingType, { message: mustBeOneOf('Type', AdminBookingType) })
  type?: AdminBookingType;

  @ApiPropertyOptional({
    enum: BookingStatus,
    description: 'COMPLETED applies to hotel bookings only.',
  })
  @IsOptional()
  @IsEnum(BookingStatus, { message: mustBeOneOf('Status', BookingStatus) })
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
