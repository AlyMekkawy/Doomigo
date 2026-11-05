import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Matches } from 'class-validator';

import { PASSWORD_RULE } from '../../../config/business.constants';

// ACC-08: a logged-in user re-authenticates and picks a new password.
export class ChangePasswordDto {
  @ApiProperty({ example: 'secret123', description: 'The password currently in use' })
  @IsString({ message: 'Current password is required' })
  @IsNotEmpty({ message: 'Current password is required' })
  currentPassword: string;

  @ApiProperty({
    example: 'brandnew42',
    minLength: 8,
    description:
      'At least 8 characters, with at least one letter and one digit; must differ from the current password',
  })
  @IsString({ message: 'New password is required' })
  @Matches(PASSWORD_RULE, {
    message:
      'Password must be at least 8 characters and contain a letter and a digit',
  })
  newPassword: string;
}
