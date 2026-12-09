import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, Matches, ValidateBy } from 'class-validator';

import { BOOKING_REFERENCE_REGEX } from '../../../common/booking/booking-reference';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { BookingStatus } from '../../../common/enums/shared.enums';
import { isCalendarDate } from '../../../common/schemas/schema.validators';
import { IsCalendarDate } from '../../hotels/dto/update-room-availability.dto';

// HTL-22: a moderator sees only reservations that were booked; a Pending Payment hold and an
// Expired one never are.
export const MODERATOR_VISIBLE_STATUSES = [
  BookingStatus.CONFIRMED,
  BookingStatus.COMPLETED,
  BookingStatus.CANCELLED,
] as const;

export type ModeratorVisibleStatus =
  (typeof MODERATOR_VISIBLE_STATUSES)[number];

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

// HTL-22: the reservations of the moderator's hotel, one page at a time (GEN-05).
export class ListHotelReservationsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: MODERATOR_VISIBLE_STATUSES,
    description: 'Only this status; by default all three.',
  })
  @IsOptional()
  @IsIn(MODERATOR_VISIBLE_STATUSES)
  status?: ModeratorVisibleStatus;

  @ApiPropertyOptional({
    format: 'date',
    example: '2026-12-01',
    description:
      'Only stays with a night on or after this date (check-out after it).',
  })
  @IsOptional()
  @IsCalendarDate()
  from?: string;

  @ApiPropertyOptional({
    format: 'date',
    example: '2026-12-31',
    description:
      'Only stays with a night on or before this date (check-in on or before it); not before `from`.',
  })
  @IsOptional()
  @IsCalendarDate()
  @IsNotBeforeFrom()
  to?: string;

  @ApiPropertyOptional({
    format: 'date',
    example: '2026-12-03',
    description:
      'Only stays that check in on this date (arrivals); combines with the other filters.',
  })
  @IsOptional()
  @IsCalendarDate()
  checkInDate?: string;

  // M-15 links a booked night straight to its reservation.
  @ApiPropertyOptional({
    example: 'DGH4F2',
    description:
      'Only the reservation with this booking reference (6 letters or digits, any case); combines with the other filters.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @Matches(BOOKING_REFERENCE_REGEX, {
    message: 'reference must be 6 letters or digits',
  })
  reference?: string;
}
