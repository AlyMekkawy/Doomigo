import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';

import { PASSWORD_RULE } from '../../../config/business.constants';

// ACC-07a: the password that replaces an admin-issued temporary password.
export class ResetPasswordDto {
  @ApiProperty({
    example: 'brandnew42',
    minLength: 8,
    description:
      'At least 8 characters, with at least one letter and one digit; must differ from the temporary password',
  })
  @IsString({ message: 'New password is required' })
  @Matches(PASSWORD_RULE, {
    message:
      'Password must be at least 8 characters and contain a letter and a digit',
  })
  newPassword: string;
}
