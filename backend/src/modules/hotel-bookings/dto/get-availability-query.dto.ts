import { ApiProperty } from '@nestjs/swagger';
import { ValidateBy } from 'class-validator';

import { isCalendarDate } from '../../../common/schemas/schema.validators';
import { MAX_AVAILABILITY_RANGE_DAYS } from '../../../config/business.constants';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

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

const IsWithinRangeLimit = () =>
  ValidateBy({
    name: 'isWithinRangeLimit',
    validator: {
      validate: (value: unknown, args) => {
        const start = (args?.object as { startDate?: unknown } | undefined)
          ?.startDate;
        if (typeof value !== 'string' || typeof start !== 'string') return true;
        if (!isCalendarDate(value) || !isCalendarDate(start)) return true;
        if (value < start) return false;
        const nights = (Date.parse(value) - Date.parse(start)) / MS_PER_DAY + 1;
        return nights <= MAX_AVAILABILITY_RANGE_DAYS;
      },
      defaultMessage: () =>
        `endDate must be on or after startDate, at most ${MAX_AVAILABILITY_RANGE_DAYS} nights in total`,
    },
  });

export class GetAvailabilityQueryDto {
  @ApiProperty({ format: 'date', example: '2026-12-01' })
  @IsCalendarDate()
  startDate: string;

  @ApiProperty({
    format: 'date',
    example: '2026-12-07',
    description: `Last night shown, included; at most ${MAX_AVAILABILITY_RANGE_DAYS} nights in total`,
  })
  @IsCalendarDate()
  @IsWithinRangeLimit()
  endDate: string;
}
