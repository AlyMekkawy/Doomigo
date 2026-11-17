import { ApiPropertyOptional } from '@nestjs/swagger';
import { ValidateBy, ValidateIf } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { isCalendarDate } from '../../../common/schemas/schema.validators';

export const IsCalendarDate = () =>
  ValidateBy({
    name: 'isCalendarDate',
    validator: {
      validate: (value: unknown) =>
        typeof value === 'string' && isCalendarDate(value),
      defaultMessage: (args) =>
        `${args?.property ?? 'value'} must be a real date in YYYY-MM-DD format`,
    },
  });

export const IsAfterCheckIn = () =>
  ValidateBy({
    name: 'isAfterCheckIn',
    validator: {
      validate: (value: unknown, args) => {
        const checkIn = (args?.object as { checkInDate?: unknown } | undefined)
          ?.checkInDate;
        if (typeof value !== 'string' || typeof checkIn !== 'string')
          return true;
        if (!isCalendarDate(value) || !isCalendarDate(checkIn)) return true;
        return value > checkIn;
      },
      defaultMessage: () => 'checkOutDate must be after checkInDate',
    },
  });

const hasAnyStayDate = (query: GetHotelDetailsQueryDto) =>
  query.checkInDate !== undefined || query.checkOutDate !== undefined;

export class GetHotelDetailsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    format: 'date',
    example: '2026-12-01',
    description:
      "First night of the stay (YYYY-MM-DD), not before today in the hotel's time zone. Send with checkOutDate to get availableRooms.",
  })
  @ValidateIf(hasAnyStayDate)
  @IsCalendarDate()
  checkInDate?: string;

  @ApiPropertyOptional({
    format: 'date',
    example: '2026-12-03',
    description:
      'Departure date (YYYY-MM-DD), after checkInDate; that night is not part of the stay.',
  })
  @ValidateIf(hasAnyStayDate)
  @IsCalendarDate()
  @IsAfterCheckIn()
  checkOutDate?: string;
}
