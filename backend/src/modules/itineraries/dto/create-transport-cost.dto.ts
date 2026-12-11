import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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

export const upper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

// ITN-16: a transport cost between two cities of the itinerary, taken on one of its days.
export class CreateTransportCostDto {
  @ApiProperty({ example: 'cairo', description: 'Reference city id; must be a city in days' })
  @Transform(trim)
  @IsString({ message: 'From city is required' })
  @IsNotEmpty({ message: 'From city is required' })
  fromCityId: string;

  @ApiProperty({ example: 'alexandria', description: 'Reference city id; must be a city in days' })
  @Transform(trim)
  @IsString({ message: 'To city is required' })
  @IsNotEmpty({ message: 'To city is required' })
  toCityId: string;

  @ApiProperty({
    example: '6730b1f2a1b2c3d4e5f60001',
    description: 'Id of the day (days[].id) the trip is taken on',
  })
  @Transform(trim)
  @IsMongoId({ message: 'Day must be a day id' })
  dayId: string;

  @ApiPropertyOptional({ enum: TransportMode })
  @ValidateIf(isProvided)
  @IsEnum(TransportMode, { message: 'Mode must be a valid transport mode' })
  mode?: TransportMode;

  @ApiPropertyOptional({
    example: 'Morning train',
    maxLength: MAX_TRANSPORT_COST_DESCRIPTION_LENGTH,
  })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'Description must be text' })
  @MaxLength(MAX_TRANSPORT_COST_DESCRIPTION_LENGTH, {
    message: `Description must be at most ${MAX_TRANSPORT_COST_DESCRIPTION_LENGTH} characters`,
  })
  description?: string;

  @ApiProperty({
    example: 2500,
    minimum: 0,
    maximum: MAX_AMOUNT_MINOR,
    description: 'Amount in minor units (e.g. cents)',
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
  @Matches(CURRENCY_REGEX, { message: 'Currency must be a 3-letter code' })
  currency: string;
}
