import { ApiPropertyOptional } from '@nestjs/swagger';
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
import { isProvided, trim } from './create-itinerary.dto';
import { upper } from './create-transport-cost.dto';

// ITN-14: only the fields sent change. null or "" clears the description; category, amount
// and currency can be changed but not removed.
export class UpdateBudgetEntryDto {
  @ApiPropertyOptional({ enum: BudgetCategory })
  @ValidateIf(isProvided)
  @IsEnum(BudgetCategory, {
    message: 'Category must be FOOD, ACCOMMODATION, LOCAL_TRANSPORT or ACTIVITY',
  })
  category?: BudgetCategory;

  @ApiPropertyOptional({ example: 45000, minimum: 0, maximum: MAX_AMOUNT_MINOR })
  @ValidateIf(isProvided)
  @IsInt({ message: 'Amount must be a whole number of minor units' })
  @Min(0, { message: 'Amount cannot be negative' })
  @Max(MAX_AMOUNT_MINOR, {
    message: `Amount must be at most ${MAX_AMOUNT_MINOR} minor units`,
  })
  amountMinor?: number;

  @ApiPropertyOptional({ example: 'EGP', description: 'ISO 4217 code from the supported list (GEN-12)' })
  @Transform(upper)
  @ValidateIf(isProvided)
  @IsString({ message: 'Currency must be a currency code' })
  @Matches(CURRENCY_REGEX, { message: 'Currency must be a 3-letter code' })
  currency?: string;

  @ApiPropertyOptional({
    type: String,
    example: 'Dinner',
    nullable: true,
    description: 'null or an empty string clears it',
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
