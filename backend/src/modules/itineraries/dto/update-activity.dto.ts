import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsNotEmpty,
  IsObject,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { LOCAL_TIME_REGEX } from '../../../common/schemas/schema.validators';
import {
  MAX_ACTIVITY_DESCRIPTION_LENGTH,
  MAX_ACTIVITY_TITLE_LENGTH,
} from '../../../config/business.constants';
import { isProvided, trim } from './create-itinerary.dto';
import { ActivityCostDto, isSet } from './create-activity.dto';

// ITN-10: only the fields sent change. null (or "" for the description) clears an
// optional field; the name can be changed but not removed.
export class UpdateActivityDto {
  @ApiPropertyOptional({
    example: 'Pyramids at sunrise',
    maxLength: MAX_ACTIVITY_TITLE_LENGTH,
    description: "The activity's name",
  })
  @Transform(trim)
  @ValidateIf(isProvided)
  @IsString({ message: 'Name must be text' })
  @IsNotEmpty({ message: 'Name cannot be blank' })
  @MaxLength(MAX_ACTIVITY_TITLE_LENGTH, {
    message: `Name must be at most ${MAX_ACTIVITY_TITLE_LENGTH} characters`,
  })
  title?: string;

  @ApiPropertyOptional({
    example: 'Guided tour',
    nullable: true,
    maxLength: MAX_ACTIVITY_DESCRIPTION_LENGTH,
  })
  @Transform(trim)
  @ValidateIf(isSet)
  @IsString({ message: 'Description must be text' })
  @MaxLength(MAX_ACTIVITY_DESCRIPTION_LENGTH, {
    message: `Description must be at most ${MAX_ACTIVITY_DESCRIPTION_LENGTH} characters`,
  })
  description?: string | null;

  @ApiPropertyOptional({ example: '06:00', nullable: true, description: 'Local time, HH:mm' })
  @ValidateIf(isSet)
  @IsString({ message: 'Time must be in HH:mm format' })
  @Matches(LOCAL_TIME_REGEX, { message: 'Time must be in HH:mm format' })
  startTime?: string | null;

  @ApiPropertyOptional({ type: ActivityCostDto, nullable: true })
  @ValidateIf(isSet)
  @IsObject({ message: 'Cost must be { amountMinor, currency }' })
  @ValidateNested()
  @Type(() => ActivityCostDto)
  cost?: ActivityCostDto | null;
}
