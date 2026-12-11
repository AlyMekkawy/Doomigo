import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';

// ACC-02: the token from the emailed link (<APP_URL>/verify-email?token=...).
export class VerifyEmailDto {
  @ApiProperty({
    example: 'Qm9vay1hLWZsaWdodC10b2tlbi1leGFtcGxlLTEyMzQ1Njc4',
    maxLength: 128,
    pattern: '^[A-Za-z0-9_-]+$',
    description: 'The token query parameter of the verification link',
  })
  @IsString({ message: 'Verification token is required' })
  @IsNotEmpty({ message: 'Verification token is required' })
  @MaxLength(128, { message: 'Verification token is invalid' })
  @Matches(/^[A-Za-z0-9_-]+$/, { message: 'Verification token is invalid' })
  token: string;
}
