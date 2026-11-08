import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, ValidateIf } from 'class-validator';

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

  @ApiPropertyOptional({ example: 'Khan el-Khalili', description: 'An empty string clears the notes' })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'Notes must be text' })
  notes?: string;
}
