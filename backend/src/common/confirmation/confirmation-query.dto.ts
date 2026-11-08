import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';

import { confirmationRequired } from './confirmation.errors';

// Query strings are text: only the exact words "true" and "false" become booleans,
// anything else stays as sent and fails @IsBoolean.
const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

// GEN-03: for routes where only some requests are destructive (e.g. an edit that
// also removes photos). Always-destructive routes use @RequireConfirmation() instead.
export class ConfirmationQueryDto {
  @ApiPropertyOptional({
    type: Boolean,
    description:
      'GEN-03: send true, after the user confirmed in a dialog, when the request deletes or cancels something.',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean({ message: 'confirm must be true or false' })
  confirm?: boolean;
}

export const assertConfirmed = (query: ConfirmationQueryDto | undefined): void => {
  if (query?.confirm !== true) throw confirmationRequired();
};
