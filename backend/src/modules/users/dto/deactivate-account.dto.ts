import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

// ACC-12: "deactivate their own account after confirmation". The confirmation is the current
// password, re-entered (checked as ACC-08 does).
export class DeactivateAccountDto {
  @ApiProperty({
    example: 'secret123',
    description: 'The password currently in use, to confirm the deactivation',
  })
  @IsString({ message: 'Password is required' })
  @IsNotEmpty({ message: 'Password is required' })
  password: string;
}
