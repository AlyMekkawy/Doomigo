import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength, ValidateIf } from 'class-validator';

import { MAX_ITINERARY_DAY_NOTES_LENGTH } from '../../../config/business.constants';
import { isProvided, trim } from './create-itinerary.dto';

// ITN-05: edits a day's city or notes. Only the fields sent change; empty notes clear them.
export class UpdateItineraryDayDto {
  @ApiPropertyOptional({
    example: 'alexandria',
    description: "Reference city id; the city must be in one of the itinerary's countries",
  })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'City must be a city id' })
  @IsNotEmpty({ message: 'City cannot be blank' })
  cityId?: string;

  @ApiPropertyOptional({
    example: 'Khan el-Khalili',
    maxLength: MAX_ITINERARY_DAY_NOTES_LENGTH,
    description: 'An empty string clears the notes',
  })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'Notes must be text' })
  @MaxLength(MAX_ITINERARY_DAY_NOTES_LENGTH, {
    message: `Notes must be at most ${MAX_ITINERARY_DAY_NOTES_LENGTH} characters`,
  })
  notes?: string;
}
