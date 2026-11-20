import { ApiProperty } from '@nestjs/swagger';
import { ValidateBy } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { isCalendarDate } from '../../../common/schemas/schema.validators';
import { IsCalendarDate } from './update-room-availability.dto';

// HTL-15: check-out after check-in; only judged once both are real dates, so a malformed date
// reports its own error.
const IsAfterCheckIn = () =>
  ValidateBy({
    name: 'isAfterCheckIn',
    validator: {
      validate: (value: unknown, args) => {
        const checkIn = (args?.object as { checkInDate?: unknown } | undefined)
          ?.checkInDate;
        if (typeof value !== 'string' || typeof checkIn !== 'string') {
          return true;
        }
        if (!isCalendarDate(value) || !isCalendarDate(checkIn)) return true;
        return value > checkIn;
      },
      defaultMessage: () => 'checkOutDate must be after checkInDate',
    },
  });

// HTL-15 (Project Description §8.5): GET /api/hotels/:id/rooms/available. Both dates are required
// here; paged (GEN-05) because a hotel can have more than 10 free rooms.
export class GetAvailableRoomsQueryDto extends PaginationQueryDto {
  @ApiProperty({
    format: 'date',
    example: '2026-12-01',
    description:
      "First night of the stay (YYYY-MM-DD), not before today in the hotel's time zone",
  })
  @IsCalendarDate()
  checkInDate: string;

  @ApiProperty({
    format: 'date',
    example: '2026-12-03',
    description:
      'Departure date (YYYY-MM-DD), after checkInDate; that night is not part of the stay',
  })
  @IsCalendarDate()
  @IsAfterCheckIn()
  checkOutDate: string;
}
