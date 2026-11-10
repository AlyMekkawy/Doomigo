import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

import { ResolutionAction } from '../administration.enums';

const trimToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

// GEN-10: body of PATCH /api/admin/reports/:id.
export class ResolveReportDto {
  @ApiProperty({ enum: ResolutionAction })
  @IsEnum(ResolutionAction)
  action: ResolutionAction;

  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Kept with the report and in the audit log; not shown to the content owner.',
  })
  @IsOptional()
  @Transform(trimToUndefined)
  @IsString()
  @MaxLength(500)
  note?: string;
}

// GEN-10: optional body of PATCH /api/admin/content/:type/:id/hide.
export class HideContentDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trimToUndefined)
  @IsString()
  @MaxLength(500)
  reason?: string;
}
