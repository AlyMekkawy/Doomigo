import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsMongoId,
} from 'class-validator';

import { MAX_ITINERARY_DAYS } from '../../../config/business.constants';

// ITN-08: the new order of every day (SCHEMA.md §8.1). Moving one day means sending
// the full list with that day in its new place.
export class ReorderItineraryDaysDto {
  @ApiProperty({
    type: [String],
    example: ['6730b1f2a1b2c3d4e5f60003', '6730b1f2a1b2c3d4e5f60001', '6730b1f2a1b2c3d4e5f60002'],
    description: "Every one of the itinerary's day ids, exactly once, in the new order",
  })
  @IsArray({ message: 'dayIds must be a list of day ids' })
  @ArrayNotEmpty({ message: 'dayIds must list every day of the itinerary exactly once' })
  // An oversized list is rejected here instead of reaching the database update.
  @ArrayMaxSize(MAX_ITINERARY_DAYS, {
    message: `An itinerary has at most ${MAX_ITINERARY_DAYS} days`,
  })
  @ArrayUnique({ message: 'dayIds must not contain the same day twice' })
  @IsMongoId({ each: true, message: 'Each entry in dayIds must be a day id' })
  dayIds: string[];
}
