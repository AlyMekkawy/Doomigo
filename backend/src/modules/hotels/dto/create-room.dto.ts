import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsNotEmpty, IsString, Min } from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateRoomDto {
  @ApiProperty({
    example: '101',
    description: 'Room number or name, unique within the hotel',
  })
  @Transform(trim)
  @IsString({ message: 'Room number must be a string' })
  @IsNotEmpty({ message: 'Room number is required' })
  roomNumber: string;

  @ApiProperty({ example: 'DOUBLE' })
  @Transform(trim)
  @IsString({ message: 'Room type must be a string' })
  @IsNotEmpty({ message: 'Room type is required' })
  roomType: string;

  @ApiProperty({ example: 2, minimum: 1, description: 'Number of beds' })
  @IsInt({ message: 'Bed count must be an integer' })
  @Min(1, { message: 'Bed count must be at least 1' })
  bedCount: number;

  @ApiProperty({ example: 2, minimum: 1 })
  @IsInt({ message: 'Maximum occupancy must be an integer' })
  @Min(1, { message: 'Maximum occupancy must be at least 1' })
  maxOccupancy: number;

  @ApiProperty({
    example: 9000,
    minimum: 1,
    description:
      'Price per night in minor units of the booking currency, e.g. 9000 = 90.00 USD',
  })
  @IsInt({ message: 'Price per night must be an integer amount in minor units' })
  @Min(1, { message: 'Price per night must be greater than 0' })
  basePriceMinor: number;
}
