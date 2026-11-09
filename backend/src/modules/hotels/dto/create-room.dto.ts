import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsNotEmpty, IsString, Min } from 'class-validator';

import { trim } from './create-hotel.dto';

export class CreateRoomDto {
  @ApiProperty({
    example: '101',
    description: 'Room number or name, unique within the hotel',
  })
  @Transform(trim)
  @IsString({ message: 'Room number must be a string' })
  @IsNotEmpty({ message: 'Room number cannot be blank' })
  roomNumber: string;

  @ApiProperty({ example: 'DOUBLE', description: 'Room type, e.g. DOUBLE or SUITE' })
  @Transform(trim)
  @IsString({ message: 'Room type must be a string' })
  @IsNotEmpty({ message: 'Room type cannot be blank' })
  roomType: string;

  @ApiProperty({ example: 2, minimum: 1, description: 'Number of beds' })
  @IsInt({ message: 'Bed count must be an integer' })
  @Min(1, { message: 'Bed count must be at least 1' })
  bedCount: number;

  @ApiProperty({ example: 3, minimum: 1, description: 'Most guests the room sleeps' })
  @IsInt({ message: 'Max occupancy must be an integer' })
  @Min(1, { message: 'Max occupancy must be at least 1' })
  maxOccupancy: number;

  @ApiProperty({
    example: 12000,
    minimum: 1,
    description:
      'Price per night in minor units (e.g. cents) of the booking currency; greater than 0',
  })
  @IsInt({ message: 'Price must be an integer in minor units' })
  @Min(1, { message: 'Price must be greater than 0' })
  basePriceMinor: number;
}
