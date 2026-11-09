import { ApiProperty } from '@nestjs/swagger';

import { IsNewPassword } from './register.dto';

// ACC-07a: the password that replaces an admin-issued temporary password.
export class ResetPasswordDto {
  @ApiProperty({
    example: 'brandnew42',
    minLength: 8,
    description:
      'At least 8 characters, with at least one letter and one digit, at most 72 bytes; must differ from the temporary password',
  })
  @IsNewPassword('New password is required')
  newPassword: string;
}
