import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength, ValidateIf } from 'class-validator';

import { MAX_ITINERARY_DAY_NOTES_LENGTH } from '../../../config/business.constants';
import { isProvided, trim } from './create-itinerary.dto';

// ITN-05: the day is added at the end; its number and date come from its position.
export class AddItineraryDayDto {
  @ApiProperty({
    example: 'cairo',
    description: "Reference city id; the city must be in one of the itinerary's countries",
  })
  @Transform(trim)
  @IsString({ message: 'City is required' })
  @IsNotEmpty({ message: 'City is required' })
  cityId: string;

  @ApiPropertyOptional({
    example: 'Pyramids and the Sphinx',
    maxLength: MAX_ITINERARY_DAY_NOTES_LENGTH,
  })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'Notes must be text' })
  @MaxLength(MAX_ITINERARY_DAY_NOTES_LENGTH, {
    message: `Notes must be at most ${MAX_ITINERARY_DAY_NOTES_LENGTH} characters`,
  })
  notes?: string;
}
