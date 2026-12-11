import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsObject,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import {
  CURRENCY_REGEX,
  LOCAL_TIME_REGEX,
} from '../../../common/schemas/schema.validators';
import {
  MAX_ACTIVITY_DESCRIPTION_LENGTH,
  MAX_ACTIVITY_TITLE_LENGTH,
  MAX_AMOUNT_MINOR,
} from '../../../config/business.constants';
import { isProvided, trim } from './create-itinerary.dto';

// Present and not null: on edit, null clears an optional field.
export const isSet = (_object: object, value: unknown) =>
  value !== undefined && value !== null;

export class ActivityCostDto {
  @ApiProperty({
    example: 70000,
    minimum: 0,
    maximum: MAX_AMOUNT_MINOR,
    description: 'Amount in minor units, e.g. piastres or cents',
  })
  @IsInt({ message: 'Cost amount must be a whole number of minor units' })
  @Min(0, { message: 'Cost amount cannot be negative' })
  @Max(MAX_AMOUNT_MINOR, {
    message: `Cost amount must be at most ${MAX_AMOUNT_MINOR} minor units`,
  })
  amountMinor: number;

  @ApiProperty({
    example: 'EGP',
    description:
      'ISO 4217 currency code in uppercase (not converted to uppercase), from the supported currency list (GEN-12)',
  })
  @Transform(trim)
  @IsString({ message: 'Cost currency must be a currency code' })
  @Matches(CURRENCY_REGEX, { message: 'Cost currency must be a 3-letter code such as EGP' })
  currency: string;
}

// ITN-10. "title" is the activity's name.
export class CreateActivityDto {
  @ApiProperty({
    example: 'Giza Pyramids',
    maxLength: MAX_ACTIVITY_TITLE_LENGTH,
    description: "The activity's name",
  })
  @Transform(trim)
  @IsString({ message: 'Name is required' })
  @IsNotEmpty({ message: 'Name is required' })
  @MaxLength(MAX_ACTIVITY_TITLE_LENGTH, {
    message: `Name must be at most ${MAX_ACTIVITY_TITLE_LENGTH} characters`,
  })
  title: string;

  @ApiPropertyOptional({
    example: 'Guided tour of the pyramids and the Sphinx',
    maxLength: MAX_ACTIVITY_DESCRIPTION_LENGTH,
  })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'Description must be text' })
  @MaxLength(MAX_ACTIVITY_DESCRIPTION_LENGTH, {
    message: `Description must be at most ${MAX_ACTIVITY_DESCRIPTION_LENGTH} characters`,
  })
  description?: string;

  @ApiPropertyOptional({ example: '09:00', description: 'Local time, HH:mm' })
  @ValidateIf(isProvided)
  @IsString({ message: 'Time must be in HH:mm format' })
  @Matches(LOCAL_TIME_REGEX, { message: 'Time must be in HH:mm format' })
  startTime?: string;

  @ApiPropertyOptional({ type: ActivityCostDto })
  @ValidateIf(isProvided)
  @IsObject({ message: 'Cost must be { amountMinor, currency }' })
  @ValidateNested()
  @Type(() => ActivityCostDto)
  cost?: ActivityCostDto;
}
