import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsMongoId, IsOptional } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { BookingStatus } from '../../../common/enums/shared.enums';
import { ProviderType } from '../../users/users.enums';
import { IsCalendarDate, IsNotBeforeFrom } from './date-range.validators';

// BON-01: query parameters for the admin analytics dashboard.
// `from` and `to` are inclusive UTC days matched against the day a booking was paid (confirmedAt), or,
// if it never was, the day it was made (createdAt).
export class AdminAnalyticsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: ProviderType,
    description: 'Filter analytics to AIRLINE or HOTEL only.',
  })
  @IsOptional()
  @IsEnum(ProviderType)
  type?: ProviderType;

  @ApiPropertyOptional({
    enum: BookingStatus,
    description:
      'Only bookings with this status are counted (e.g. CANCELLED). It never changes how revenue is computed: the money paid and kept.',
  })
  @IsOptional()
  @IsEnum(BookingStatus)
  status?: BookingStatus;

  @ApiPropertyOptional({
    format: 'date',
    example: '2026-10-01',
    description:
      'Bookings paid (or, if never paid, made) on or after this UTC day (YYYY-MM-DD).',
  })
  @IsOptional()
  @IsCalendarDate()
  from?: string;

  @ApiPropertyOptional({
    format: 'date',
    example: '2026-10-31',
    description:
      'Bookings paid (or, if never paid, made) on or before this UTC day (YYYY-MM-DD); not before `from`.',
  })
  @IsOptional()
  @IsCalendarDate()
  @IsNotBeforeFrom()
  to?: string;

  @ApiPropertyOptional({
    example: '654321654321654321654321',
    description: 'Filter analytics for a specific airline or hotel ID.',
  })
  @IsOptional()
  @IsMongoId()
  providerId?: string;
}
