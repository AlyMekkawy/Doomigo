import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

import {
  CURRENCY_REGEX,
  E164_PHONE_REGEX,
} from '../../../common/schemas/schema.validators';
import { MAX_USER_NAME_LENGTH } from '../../../config/business.constants';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const normalizeCurrency = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

// ACC-09: every field is optional for PATCH, but null and empty values are invalid.
export class UpdateUserProfileDto {
  @ApiPropertyOptional({ example: 'Jane Traveler', maxLength: MAX_USER_NAME_LENGTH })
  @Transform(trim)
  @ValidateIf((_object, value) => value !== undefined)
  @IsString({ message: 'Name must be a string' })
  @IsNotEmpty({ message: 'Name is required' })
  @MaxLength(MAX_USER_NAME_LENGTH, {
    message: `Name must be at most ${MAX_USER_NAME_LENGTH} characters`,
  })
  name?: string;

  @ApiPropertyOptional({
    example: '+201001234567',
    description: 'Phone number in E.164 format',
  })
  @Transform(trim)
  @ValidateIf((_object, value) => value !== undefined)
  @IsString({ message: 'Phone must be a string' })
  @Matches(E164_PHONE_REGEX, {
    message: 'Phone must be a valid E.164 phone number',
  })
  phone?: string;

  @ApiPropertyOptional({
    example: 'EGP',
    minLength: 3,
    maxLength: 3,
    description: 'Three-letter display currency code',
  })
  @Transform(normalizeCurrency)
  @ValidateIf((_object, value) => value !== undefined)
  @IsString({ message: 'Display currency must be a string' })
  @Matches(CURRENCY_REGEX, {
    message: 'Display currency must be a three-letter currency code',
  })
  displayCurrency?: string;
}
