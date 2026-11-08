import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

import { toUppercase, trim } from './create-airline.dto';

const isProvided = (_object: object, value: unknown) => value !== undefined;

export class UpdateAirlineDto {
  @ApiPropertyOptional({
    example: 'EgyptAir',
    description: 'Updated airline name (1–100 characters)',
  })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'Name must be a string' })
  @IsNotEmpty({ message: 'Name cannot be blank' })
  @MaxLength(100, { message: 'Name must not exceed 100 characters' })
  name?: string;

  @ApiPropertyOptional({
    example: 'MS',
    description: 'Updated 2-character alphanumeric IATA airline code',
  })
  @Transform(toUppercase)
  @ValidateIf(isProvided)
  @IsString({ message: 'Code must be a string' })
  @Matches(/^[A-Za-z0-9]{2}$/, {
    message: 'Code must be exactly 2 alphanumeric characters',
  })
  code?: string;

  @ApiPropertyOptional({
    example: 'Flag carrier of Egypt founded in 1932',
    description: 'Updated airline description (up to 1000 characters)',
  })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'Description must be a string' })
  @MaxLength(1000, { message: 'Description must not exceed 1000 characters' })
  description?: string;
}

export class UpdateAirlineRequestBody extends UpdateAirlineDto {
  @ApiPropertyOptional({
    type: 'string',
    format: 'binary',
    description:
      'New logo image (JPG or PNG, max 5 MB; multipart/form-data; replaces existing logo)',
  })
  logo?: unknown;
}

