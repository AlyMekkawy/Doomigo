import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  MaxLength,
  Min,
  ValidateBy,
  ValidateIf,
} from 'class-validator';

import { isCalendarDate } from '../../../common/schemas/schema.validators';
import { MAX_AVAILABILITY_RANGE_DAYS } from '../../../config/business.constants';
import { trim } from './create-hotel.dto';

export const MAX_BLOCKED_REASON_LENGTH = 500;
export const AVAILABILITY_STATUSES = ['BLOCKED', 'AVAILABLE'] as const;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

// Exported for the HTL-08 availability view, which takes the same date range.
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

export const IsWithinRange = () =>
  ValidateBy({
    name: 'isWithinRange',
    validator: {
      validate: (value: unknown, args) => {
        const start = (args?.object as { startDate?: unknown } | undefined)
          ?.startDate;
        if (typeof value !== 'string' || typeof start !== 'string') return true;
        if (!isCalendarDate(value) || !isCalendarDate(start)) return true;
        if (value < start) return false;
        return (
          (Date.parse(value) - Date.parse(start)) / MS_PER_DAY + 1 <=
          MAX_AVAILABILITY_RANGE_DAYS
        );
      },
      defaultMessage: () =>
        `endDate must be on or after startDate, at most ${MAX_AVAILABILITY_RANGE_DAYS} nights in total`,
    },
  });

const isProvided = (_dto: object, value: unknown) => value !== undefined;

// Exactly one of remove / priceMinor / status must be sent.
const ExactlyOneAction = () =>
  ValidateBy({
    name: 'exactlyOneAction',
    validator: {
      validate: (_value: unknown, args) => {
        const dto = args?.object as UpdateRoomAvailabilityDto;
        const sent = [dto.remove, dto.priceMinor, dto.status].filter(
          (value) => value !== undefined,
        );
        return sent.length === 1;
      },
      defaultMessage: () =>
        'Send exactly one of remove: true, priceMinor, or status',
    },
  });

const OnlyWhenBlocking = () =>
  ValidateBy({
    name: 'onlyWhenBlocking',
    validator: {
      validate: (_value: unknown, args) =>
        (args?.object as UpdateRoomAvailabilityDto | undefined)?.status ===
        'BLOCKED',
      defaultMessage: () => 'A reason is only allowed when blocking',
    },
  });

export class UpdateRoomAvailabilityDto {
  @ApiProperty({
    format: 'date',
    example: '2026-12-01',
    description:
      "First night of the range (YYYY-MM-DD), not before today in the hotel's time zone",
  })
  @IsCalendarDate()
  startDate: string;

  @ApiProperty({
    format: 'date',
    example: '2026-12-05',
    description: `Last night of the range, included; at most ${MAX_AVAILABILITY_RANGE_DAYS} nights in total`,
  })
  @IsCalendarDate()
  @IsWithinRange()
  @ExactlyOneAction()
  endDate: string;

  @ApiPropertyOptional({
    example: true,
    description:
      'true removes the available and blocked nights in the range; rejected with 409 if any night is held or booked',
  })
  @ValidateIf(isProvided)
  @IsBoolean({ message: 'remove must be a boolean' })
  @Equals(true, { message: 'remove can only be true' })
  remove?: boolean;

  @ApiPropertyOptional({
    example: 15000,
    minimum: 1,
    description:
      'Sets this price (minor units) on the available and blocked nights in the range; held and booked nights keep theirs',
  })
  @ValidateIf(isProvided)
  @IsInt({ message: 'Price must be an integer in minor units' })
  @Min(1, { message: 'Price must be greater than 0' })
  priceMinor?: number;

  @ApiPropertyOptional({
    enum: AVAILABILITY_STATUSES,
    example: 'BLOCKED',
    description:
      'BLOCKED blocks the available nights in the range (rejected with 409 if any night is held or booked); AVAILABLE unblocks the blocked ones',
  })
  @ValidateIf(isProvided)
  @IsIn(AVAILABILITY_STATUSES, {
    message: 'status must be BLOCKED or AVAILABLE',
  })
  status?: (typeof AVAILABILITY_STATUSES)[number];

  @ApiPropertyOptional({
    example: 'Renovation',
    description: `Why the nights are blocked; only with status BLOCKED, at most ${MAX_BLOCKED_REASON_LENGTH} characters`,
  })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'Reason must be a string' })
  @IsNotEmpty({ message: 'Reason cannot be blank' })
  @MaxLength(MAX_BLOCKED_REASON_LENGTH, {
    message: `Reason must be at most ${MAX_BLOCKED_REASON_LENGTH} characters`,
  })
  @OnlyWhenBlocking()
  blockedReason?: string;
}
