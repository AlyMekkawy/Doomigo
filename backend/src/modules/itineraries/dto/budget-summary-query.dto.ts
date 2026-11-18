import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, Matches } from 'class-validator';

// ITN-18: an optional currency to show the budget in instead of the user's preferred one. It
// must also be a supported currency (GEN-12), checked by the service (400 INVALID_CURRENCY).
export class BudgetSummaryQueryDto {
  @ApiPropertyOptional({
    example: 'EGP',
    description:
      "A supported 3-letter currency code. Default: the user's preferred currency (ACC-09), else the itinerary's displayCurrency.",
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter code' })
  currency?: string;
}
