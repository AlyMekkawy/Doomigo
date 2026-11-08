import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const toUppercase = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

export class CreateAirlineDto {
  @ApiProperty({
    example: 'EgyptAir',
    description: 'Airline name (1–100 characters)',
  })
  @Transform(trim)
  @IsString({ message: 'Name must be a string' })
  @IsNotEmpty({ message: 'Name is required' })
  @MaxLength(100, { message: 'Name must not exceed 100 characters' })
  name: string;

  @ApiProperty({
    example: 'MS',
    description: '2-character alphanumeric IATA airline code',
  })
  @Transform(toUppercase)
  @IsString({ message: 'Code must be a string' })
  @Matches(/^[A-Za-z0-9]{2}$/, {
    message: 'Code must be exactly 2 alphanumeric characters',
  })
  code: string;

  @ApiPropertyOptional({
    example: 'Flag carrier of Egypt founded in 1932',
    description: 'Optional description of the airline (up to 1000 characters)',
  })
  @Transform(trim)
  @IsOptional()
  @IsString({ message: 'Description must be a string' })
  @MaxLength(1000, { message: 'Description must not exceed 1000 characters' })
  description?: string;
}

export class CreateAirlineRequestBody extends CreateAirlineDto {
  @ApiPropertyOptional({
    type: 'string',
    format: 'binary',
    description: 'Logo image (JPG or PNG, max 5 MB; multipart/form-data)',
  })
  logo?: unknown;
}

