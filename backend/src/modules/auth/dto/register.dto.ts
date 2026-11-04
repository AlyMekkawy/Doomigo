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
} from 'class-validator';

import {
  MAX_USER_NAME_LENGTH,
  PASSWORD_RULE,
} from '../../../config/business.constants';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const normalizeEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

// ACC-01: registration form. Never accepts role or any other account field.
export class RegisterDto {
  @ApiProperty({ example: 'Jane Traveler', maxLength: MAX_USER_NAME_LENGTH })
  @Transform(trim)
  @IsString({ message: 'Name is required' })
  @IsNotEmpty({ message: 'Name is required' })
  @MaxLength(MAX_USER_NAME_LENGTH, {
    message: `Name must be at most ${MAX_USER_NAME_LENGTH} characters`,
  })
  name: string;

  @ApiProperty({ example: 'jane@example.com' })
  @Transform(normalizeEmail)
  @IsEmail({}, { message: 'Enter a valid email address' })
  email: string;

  @ApiProperty({
    example: 'secret123',
    minLength: 8,
    description: 'At least 8 characters, with at least one letter and one digit',
  })
  @IsString({ message: 'Password is required' })
  @Matches(PASSWORD_RULE, {
    message:
      'Password must be at least 8 characters and contain a letter and a digit',
  })
  password: string;

  @ApiProperty({
    example: true,
    description: 'Must be true: the user accepts the terms and privacy policy',
  })
  @IsBoolean({ message: 'You must accept the terms and privacy policy' })
  @Equals(true, { message: 'You must accept the terms and privacy policy' })
  acceptedTerms: boolean;
}
