import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsMongoId,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { AuditAction } from '../administration.enums';
import { IsCalendarDate, IsNotBeforeFrom } from './date-range.validators';

// GEN-07: query for the admin audit log. `from` / `to` are inclusive UTC days matched
// against the time the entry was written (createdAt).
export class ListAuditLogsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: AuditAction })
  @IsOptional()
  @IsEnum(AuditAction)
  action?: AuditAction;

  @ApiPropertyOptional({
    description: 'User id of the actor. SYSTEM entries have no actor.',
  })
  @IsOptional()
  @IsMongoId()
  actorUserId?: string;

  @ApiPropertyOptional({
    example: 'USER',
    maxLength: 50,
    description:
      'Kind of record acted on, e.g. USER, HOTEL, AIRLINE, CONTENT_REPORT, BLOG_POST.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  targetType?: string;

  @ApiPropertyOptional({ description: 'Id of the record acted on.' })
  @IsOptional()
  @IsMongoId()
  targetId?: string;

  @ApiPropertyOptional({
    format: 'date',
    example: '2026-11-01',
    description: 'Written on or after this UTC day (YYYY-MM-DD).',
  })
  @IsOptional()
  @IsCalendarDate()
  from?: string;

  @ApiPropertyOptional({
    format: 'date',
    example: '2026-11-30',
    description:
      'Written on or before this UTC day (YYYY-MM-DD); not before `from`.',
  })
  @IsOptional()
  @IsCalendarDate()
  @IsNotBeforeFrom()
  to?: string;
}
