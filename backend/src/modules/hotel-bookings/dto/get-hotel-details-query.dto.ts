import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  Max,
  Min,
  ValidateBy,
  ValidateIf,
} from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import {
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
} from '../../../config/business.constants';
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

  // GEN-05: page / limit page the reviews; these page availableRooms.
  @ApiPropertyOptional({
    minimum: 1,
    default: 1,
    description: 'Page of availableRooms (with checkInDate and checkOutDate)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  roomsPage: number = 1;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_PAGE_LIMIT,
    default: DEFAULT_PAGE_LIMIT,
    description: 'Rooms per page of availableRooms',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_LIMIT)
  roomsLimit: number = DEFAULT_PAGE_LIMIT;
}
