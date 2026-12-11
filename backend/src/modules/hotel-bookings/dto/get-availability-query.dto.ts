import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { MAX_AVAILABILITY_RANGE_DAYS } from '../../../config/business.constants';
// Same date-range rules as the HTL-05/06 availability PATCH, so the two cannot drift apart.
import {
  IsCalendarDate,
  IsWithinRange,
} from '../../hotels/dto/update-room-availability.dto';
import { trim } from '../../hotels/dto/create-hotel.dto';

// GEN-05: page and limit page the rooms (rows); each room keeps every night of the range.
export class GetAvailabilityQueryDto extends PaginationQueryDto {
  @ApiProperty({ format: 'date', example: '2026-12-01' })
  @IsCalendarDate()
  startDate: string;

  @ApiProperty({
    format: 'date',
    example: '2026-12-07',
    description: `Last night shown, included; at most ${MAX_AVAILABILITY_RANGE_DAYS} nights in total`,
  })
  @IsCalendarDate()
  @IsWithinRange()
  endDate: string;

  // M-15's type filter: rooms of this type only, matched as typed on the room (trimmed).
  @ApiPropertyOptional({
    example: 'DOUBLE',
    maxLength: 100,
    description:
      "Only rooms of this type (exact, case-sensitive, as in the response's roomTypes)",
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  roomType?: string;
}
