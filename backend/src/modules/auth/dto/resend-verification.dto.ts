import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, MaxLength } from 'class-validator';

// ACC-02: only a signed-out caller needs the email; a session already says who is asking.
export class ResendVerificationDto {
  @ApiPropertyOptional({ example: 'jane@example.com', description: 'Required without a session; ignored with one.' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsOptional()
  @MaxLength(254, { message: 'Enter a valid email address' })
  @IsEmail({}, { message: 'Enter a valid email address' })
  email?: string;
}
