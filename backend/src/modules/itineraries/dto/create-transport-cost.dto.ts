import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsMongoId,
  IsNotEmpty,
  IsString,
  Matches,
  Min,
  ValidateIf,
} from 'class-validator';

import { CURRENCY_REGEX } from '../../../common/schemas/schema.validators';
import { TransportMode } from '../itineraries.enums';
import { isProvided, trim } from './create-itinerary.dto';

const upper = ({ value }: { value: unknown }) =>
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

  @ApiProperty({ description: 'Id of the day (days[].id) the trip is taken on' })
  @Transform(trim)
  @IsMongoId({ message: 'Day must be a day id' })
  dayId: string;

  @ApiPropertyOptional({ enum: TransportMode })
  @ValidateIf(isProvided)
  @IsEnum(TransportMode, { message: 'Mode must be a valid transport mode' })
  mode?: TransportMode;

  @ApiPropertyOptional({ example: 'Morning train' })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'Description must be text' })
  description?: string;

  @ApiProperty({ example: 2500, description: 'Amount in minor units (e.g. cents)' })
  @IsInt({ message: 'Amount must be a whole number of minor units' })
  @Min(0, { message: 'Amount cannot be negative' })
  amountMinor: number;

  @ApiProperty({ example: 'USD' })
  @Transform(upper)
  @Matches(CURRENCY_REGEX, { message: 'Currency must be a 3-letter code' })
  currency: string;
}
