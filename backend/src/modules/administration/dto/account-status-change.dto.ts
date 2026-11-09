import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';

// Trimmed; a blank reason counts as no reason.
const trimToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

// ACC-16 / ACC-15: optional body of the suspend and reactivate routes. The reason is
// kept in the audit log only; it is never shown to the affected user.
export class AccountStatusChangeDto {
  @ApiPropertyOptional({
    maxLength: 500,
    example: 'Repeated abusive comments',
    description: 'Stored in the audit log only (not in the user notification).',
  })
  @IsOptional()
  @Transform(trimToUndefined)
  @IsString()
  @MaxLength(500)
  reason?: string;
}
