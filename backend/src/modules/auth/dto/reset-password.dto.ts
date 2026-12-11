import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

import { IsNewPassword } from './register.dto';

// ACC-07a: the password that replaces an admin-issued temporary password. With `token`, the
// same route is the Project Description's ACC-07 route: the forgotten-password reset with the
// token from the emailed link (as POST /api/auth/password-reset).
export class ResetPasswordDto {
  @ApiPropertyOptional({
    example: 'Qm9vay1hLWZsaWdodC10b2tlbi1leGFtcGxlLTEyMzQ1Njc4',
    maxLength: 128,
    pattern: '^[A-Za-z0-9_-]+$',
    description:
      'ACC-07: the token query parameter of the emailed reset link. Leave it out for ACC-07a (the password_change_token cookie is used then).',
  })
  @IsOptional()
  @IsString({ message: 'Reset token is invalid' })
  @IsNotEmpty({ message: 'Reset token is invalid' })
  @MaxLength(128, { message: 'Reset token is invalid' })
  @Matches(/^[A-Za-z0-9_-]+$/, { message: 'Reset token is invalid' })
  token?: string;

  @ApiProperty({
    example: 'brandnew42',
    minLength: 8,
    description:
      'At least 8 characters, with at least one letter and one digit, at most 72 bytes; must differ from the temporary password',
  })
  @IsNewPassword('New password is required')
  newPassword: string;
}
