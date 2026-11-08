import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, ValidateIf } from 'class-validator';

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

  @ApiPropertyOptional({ example: 'Pyramids and the Sphinx' })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'Notes must be text' })
  notes?: string;
}
