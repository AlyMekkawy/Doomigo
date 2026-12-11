import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';

import { IsNewPassword } from './register.dto';

// ACC-07: the token from the emailed link (<APP_URL>/reset-password?token=...) and the new
// password, which must meet the ACC-01 password rules.
export class PasswordResetDto {
  @ApiProperty({
    example: 'Qm9vay1hLWZsaWdodC10b2tlbi1leGFtcGxlLTEyMzQ1Njc4',
    maxLength: 128,
    pattern: '^[A-Za-z0-9_-]+$',
    description: 'The token query parameter of the reset link',
  })
  @IsString({ message: 'Reset token is required' })
  @IsNotEmpty({ message: 'Reset token is required' })
  @MaxLength(128, { message: 'Reset token is invalid' })
  @Matches(/^[A-Za-z0-9_-]+$/, { message: 'Reset token is invalid' })
  token: string;

  @ApiProperty({
    example: 'brandnew42',
    minLength: 8,
    description:
      'At least 8 characters, with at least one letter and one digit, at most 72 bytes',
  })
  @IsNewPassword('New password is required')
  newPassword: string;
}
