import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsObject,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { RoomStatus } from '../hotels.enums';
import { CreateRoomAvailabilityDto } from './create-room-availability.dto';

const isProvided = (_object: object, value: unknown) => value !== undefined;

export class UpdateRoomDto {
  @ApiPropertyOptional({ example: 2, minimum: 1, description: 'Number of beds' })
  @ValidateIf(isProvided)
  @IsInt({ message: 'Bed count must be an integer' })
  @Min(1, { message: 'Bed count must be at least 1' })
  bedCount?: number;

  @ApiPropertyOptional({ example: 2, minimum: 1 })
  @ValidateIf(isProvided)
  @IsInt({ message: 'Maximum occupancy must be an integer' })
  @Min(1, { message: 'Maximum occupancy must be at least 1' })
  maxOccupancy?: number;

  @ApiPropertyOptional({
    example: 9000,
    minimum: 1,
    description:
      'Price per night in minor units. Applies to this room and its nights from today onward that are not held or booked; existing reservations keep their price.',
  })
  @ValidateIf(isProvided)
  @IsInt({ message: 'Price per night must be an integer amount in minor units' })
  @Min(1, { message: 'Price per night must be greater than 0' })
  basePriceMinor?: number;

  @ApiPropertyOptional({
    type: CreateRoomAvailabilityDto,
    description:
      'Range of nights to stop offering, both dates included. Refused if any night in it is held or booked.',
  })
  @ValidateIf(isProvided)
  @IsObject({ message: 'Availability to remove must be a date range' })
  @ValidateNested()
  @Type(() => CreateRoomAvailabilityDto)
  removeAvailability?: CreateRoomAvailabilityDto;

  @ApiPropertyOptional({
    enum: [RoomStatus.INACTIVE],
    description:
      'Deactivates the room. Refused if it has held or booked nights from today onward.',
  })
  @ValidateIf(isProvided)
  @IsIn([RoomStatus.INACTIVE], { message: 'Status can only be set to INACTIVE' })
  status?: RoomStatus.INACTIVE;
}
