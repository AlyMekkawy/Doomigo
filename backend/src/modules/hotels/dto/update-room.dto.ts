import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsIn,
  IsInt,
  IsMongoId,
  Min,
  ValidateIf,
} from 'class-validator';

import { RoomStatus } from '../hotels.enums';

const isProvided = (_dto: object, value: unknown) => value !== undefined;

export class UpdateRoomDto {
  @ApiPropertyOptional({
    example: 2,
    minimum: 1,
    description: 'Number of beds',
  })
  @ValidateIf(isProvided)
  @IsInt({ message: 'Bed count must be an integer' })
  @Min(1, { message: 'Bed count must be at least 1' })
  bedCount?: number;

  @ApiPropertyOptional({
    example: 3,
    minimum: 1,
    description: 'Most guests the room sleeps',
  })
  @ValidateIf(isProvided)
  @IsInt({ message: 'Max occupancy must be an integer' })
  @Min(1, { message: 'Max occupancy must be at least 1' })
  maxOccupancy?: number;

  @ApiPropertyOptional({
    example: 12000,
    minimum: 1,
    description:
      'New price per night in minor units; applies to nights from today that are not held or booked. Existing reservations keep their price.',
  })
  @ValidateIf(isProvided)
  @IsInt({ message: 'Price must be an integer in minor units' })
  @Min(1, { message: 'Price must be greater than 0' })
  basePriceMinor?: number;

  @ApiPropertyOptional({
    enum: [RoomStatus.INACTIVE],
    description:
      'INACTIVE deactivates the room (excluded from search, no longer editable); send it alone. Rejected with 409 if the room has held or booked nights from today onward.',
  })
  @ValidateIf(isProvided)
  @IsIn([RoomStatus.INACTIVE], { message: 'status can only be INACTIVE' })
  status?: RoomStatus.INACTIVE;

  @ApiPropertyOptional({
    type: [String],
    description:
      "Ids of all the room's photos, each exactly once, in the order to show them; the first is the cover. Cannot be sent with status. Photos are only added when the room is created.",
  })
  @ValidateIf(isProvided)
  @IsArray({ message: 'Photo order must be a list' })
  @IsMongoId({ each: true, message: 'Each photo id must be valid' })
  photoOrder?: string[];
}
