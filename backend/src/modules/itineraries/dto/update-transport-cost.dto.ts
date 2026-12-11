import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsMongoId,
  IsNotEmpty,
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
  MAX_TRANSPORT_COST_DESCRIPTION_LENGTH,
} from '../../../config/business.constants';
import { TransportMode } from '../itineraries.enums';
import { isProvided, trim } from './create-itinerary.dto';
import { upper } from './create-transport-cost.dto';

// ITN-16: only the fields sent change; an empty description clears it.
export class UpdateTransportCostDto {
  @ApiPropertyOptional({ example: 'cairo' })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'From city must be a city id' })
  @IsNotEmpty({ message: 'From city cannot be blank' })
  fromCityId?: string;

  @ApiPropertyOptional({ example: 'alexandria' })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'To city must be a city id' })
  @IsNotEmpty({ message: 'To city cannot be blank' })
  toCityId?: string;

  @ApiPropertyOptional({ description: 'Id of the day (days[].id)' })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsMongoId({ message: 'Day must be a day id' })
  dayId?: string;

  @ApiPropertyOptional({ enum: TransportMode })
  @ValidateIf(isProvided)
  @IsEnum(TransportMode, { message: 'Mode must be a valid transport mode' })
  mode?: TransportMode;

  @ApiPropertyOptional({ example: 'Morning train' })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'Description must be text' })
  @MaxLength(MAX_TRANSPORT_COST_DESCRIPTION_LENGTH, {
    message: `Description must be at most ${MAX_TRANSPORT_COST_DESCRIPTION_LENGTH} characters`,
  })
  description?: string;

  @ApiPropertyOptional({ example: 2500, maximum: MAX_AMOUNT_MINOR })
  @ValidateIf(isProvided)
  @IsInt({ message: 'Amount must be a whole number of minor units' })
  @Min(0, { message: 'Amount cannot be negative' })
  @Max(MAX_AMOUNT_MINOR, {
    message: `Amount must be at most ${MAX_AMOUNT_MINOR} minor units`,
  })
  amountMinor?: number;

  @ApiPropertyOptional({ example: 'EGP' })
  @Transform(upper)
  @ValidateIf(isProvided)
  @Matches(CURRENCY_REGEX, { message: 'Currency must be a 3-letter code' })
  currency?: string;
}
