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

// GEN-07: query for the admin audit log. `from` / `to` are inclusive UTC days
// matched against the entry time (createdAt).
export class ListAuditLogsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: AuditAction })
  @IsOptional()
  @IsEnum(AuditAction)
  action?: AuditAction;

  @ApiPropertyOptional({
    description: 'User id of the actor (admin, moderator, ...).',
  })
  @IsOptional()
  @IsMongoId()
  actorUserId?: string;

  @ApiPropertyOptional({ example: 'USER', maxLength: 50 })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  targetType?: string;

  @ApiPropertyOptional({ description: 'Id of the affected record.' })
  @IsOptional()
  @IsMongoId()
  targetId?: string;

  @ApiPropertyOptional({
    format: 'date',
    example: '2026-11-01',
    description: 'Recorded on or after this UTC day (YYYY-MM-DD).',
  })
  @IsOptional()
  @IsCalendarDate()
  from?: string;

  @ApiPropertyOptional({
    format: 'date',
    example: '2026-11-30',
    description:
      'Recorded on or before this UTC day (YYYY-MM-DD); not before `from`.',
  })
  @IsOptional()
  @IsCalendarDate()
  @IsNotBeforeFrom()
  to?: string;
}
