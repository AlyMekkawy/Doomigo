import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  ValidateBy,
} from 'class-validator';

import {
  MAX_PASSWORD_BYTES,
  MAX_USER_NAME_LENGTH,
  PASSWORD_RULE,
} from '../../../config/business.constants';

// ACC-01 password rule, applied to every password a user chooses (register, change, reset).
// bcrypt only uses the first MAX_PASSWORD_BYTES bytes (UTF-8), so a longer password is
// rejected instead of being silently shortened.
export const IsNewPassword = (requiredMessage = 'Password is required') =>
  applyDecorators(
    IsString({ message: requiredMessage }),
    Matches(PASSWORD_RULE, {
      message:
        'Password must be at least 8 characters and contain a letter and a digit',
    }),
    ValidateBy({
      name: 'maxUtf8Bytes',
      validator: {
        validate: (value: unknown) =>
          typeof value !== 'string' ||
          Buffer.byteLength(value, 'utf8') <= MAX_PASSWORD_BYTES,
        defaultMessage: () =>
          `Password must be at most ${MAX_PASSWORD_BYTES} bytes long`,
      },
    }),
  );

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const normalizeEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

// ACC-01: registration form. Never accepts role or any other account field.
export class RegisterDto {
  @ApiProperty({
    example: 'Jane Traveler',
    minLength: 1,
    maxLength: MAX_USER_NAME_LENGTH,
    description: 'Trimmed; must not be blank',
  })
  @Transform(trim)
  @IsString({ message: 'Name is required' })
  @IsNotEmpty({ message: 'Name is required' })
  @MaxLength(MAX_USER_NAME_LENGTH, {
    message: `Name must be at most ${MAX_USER_NAME_LENGTH} characters`,
  })
  name: string;

  @ApiProperty({
    example: 'jane@example.com',
    format: 'email',
    description: 'Trimmed and lower-cased before use',
  })
  @Transform(normalizeEmail)
  @IsEmail({}, { message: 'Enter a valid email address' })
  email: string;

  @ApiProperty({
    example: 'secret123',
    minLength: 8,
    description:
      'At least 8 characters, with at least one letter and one digit; at most 72 bytes',
  })
  @IsNewPassword()
  password: string;

  @ApiProperty({
    example: true,
    description: 'Must be true: the user accepts the terms and privacy policy',
  })
  @IsBoolean({ message: 'You must accept the terms and privacy policy' })
  @Equals(true, { message: 'You must accept the terms and privacy policy' })
  acceptedTerms: boolean;
}
