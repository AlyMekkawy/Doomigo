import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

import { IsNewPassword } from './register.dto';

// ACC-08: a logged-in user re-authenticates and picks a new password.
export class ChangePasswordDto {
  @ApiProperty({
    example: 'secret123',
    description: 'The password currently in use',
  })
  @IsString({ message: 'Current password is required' })
  @IsNotEmpty({ message: 'Current password is required' })
  currentPassword: string;

  @ApiProperty({
    example: 'brandnew42',
    minLength: 8,
    description:
      'At least 8 characters, with at least one letter and one digit, at most 72 bytes; must differ from the current password',
  })
  @IsNewPassword('New password is required')
  newPassword: string;
}
