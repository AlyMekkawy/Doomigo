import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';

const normalizeEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

// ACC-07: request a reset link. Only the format is checked; whether the email belongs to
// an account is never revealed.
export class ForgotPasswordDto {
  @ApiProperty({
    example: 'jane@example.com',
    format: 'email',
    maxLength: 254,
    description: 'Trimmed and lower-cased before use',
  })
  @Transform(normalizeEmail)
  @IsString({ message: 'Email is required' })
  @IsNotEmpty({ message: 'Email is required' })
  @MaxLength(254, { message: 'Enter a valid email address' })
  @IsEmail({}, { message: 'Enter a valid email address' })
  email: string;
}
