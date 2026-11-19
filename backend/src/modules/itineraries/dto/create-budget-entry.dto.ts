import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

import { CURRENCY_REGEX } from '../../../common/schemas/schema.validators';
import {
  MAX_AMOUNT_MINOR,
  MAX_BUDGET_ENTRY_DESCRIPTION_LENGTH,
} from '../../../config/business.constants';
import { BudgetCategory } from '../itineraries.enums';
import { isSet } from './create-activity.dto';
import { trim } from './create-itinerary.dto';
import { upper } from './create-transport-cost.dto';

// ITN-14: a non-negative amount spent on one day, in one of the four categories and a
// supported currency (GEN-12; checked in the service).
export class CreateBudgetEntryDto {
  @ApiProperty({ enum: BudgetCategory, example: BudgetCategory.FOOD })
  @IsEnum(BudgetCategory, {
    message: 'Category must be FOOD, ACCOMMODATION, LOCAL_TRANSPORT or ACTIVITY',
  })
  category: BudgetCategory;

  @ApiProperty({
    example: 30000,
    minimum: 0,
    maximum: MAX_AMOUNT_MINOR,
    description: 'Amount in minor units, e.g. piastres or cents',
  })
  @IsInt({ message: 'Amount must be a whole number of minor units' })
  @Min(0, { message: 'Amount cannot be negative' })
  @Max(MAX_AMOUNT_MINOR, {
    message: `Amount must be at most ${MAX_AMOUNT_MINOR} minor units`,
  })
  amountMinor: number;

  @ApiProperty({
    example: 'EGP',
    description: 'ISO 4217 code from the supported currency list (GEN-12)',
  })
  @Transform(upper)
  @IsString({ message: 'Currency is required' })
  @Matches(CURRENCY_REGEX, { message: 'Currency must be a 3-letter code' })
  currency: string;

  @ApiPropertyOptional({
    type: String,
    example: 'Koshary lunch',
    nullable: true,
    maxLength: MAX_BUDGET_ENTRY_DESCRIPTION_LENGTH,
  })
  @Transform(trim)
  @ValidateIf(isSet)
  @IsString({ message: 'Description must be text' })
  @MaxLength(MAX_BUDGET_ENTRY_DESCRIPTION_LENGTH, {
    message: `Description must be at most ${MAX_BUDGET_ENTRY_DESCRIPTION_LENGTH} characters`,
  })
  description?: string | null;
}
