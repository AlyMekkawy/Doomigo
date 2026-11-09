import { ApiProperty } from '@nestjs/swagger';
import { ValidateBy } from 'class-validator';

import { isCalendarDate } from '../../../common/schemas/schema.validators';
import { MAX_AVAILABILITY_RANGE_DAYS } from '../../../config/business.constants';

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

const IsOnOrAfterStartDate = () =>
  ValidateBy({
    name: 'isOnOrAfterStartDate',
    validator: {
      validate: (value: unknown, args) => {
        const start = (args?.object as { startDate?: unknown } | undefined)
          ?.startDate;
        if (typeof value !== 'string' || typeof start !== 'string') return true;
        if (!isCalendarDate(value) || !isCalendarDate(start)) return true;
        return value >= start;
      },
      defaultMessage: () => 'endDate must be on or after startDate',
    },
  });

export class CreateRoomAvailabilityDto {
  @ApiProperty({
    format: 'date',
    example: '2026-12-01',
    description:
      "First bookable night (YYYY-MM-DD), not before today in the hotel's time zone",
  })
  @IsCalendarDate()
  startDate: string;

  @ApiProperty({
    format: 'date',
    example: '2026-12-05',
    description: `Last bookable night (YYYY-MM-DD), included in the range; at most ${MAX_AVAILABILITY_RANGE_DAYS} nights in total`,
  })
  @IsCalendarDate()
  @IsOnOrAfterStartDate()
  endDate: string;
}
