import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';

import { LOCAL_TIME_REGEX } from '../../../common/schemas/schema.validators';

export class UpdateHotelPoliciesDto {
  @ApiProperty({
    example: '14:00',
    description: "Standard check-in time, local to the hotel (HH:mm, 24-hour)",
  })
  @IsString({ message: 'Check-in time must be a string' })
  @Matches(LOCAL_TIME_REGEX, { message: 'Check-in time must be in HH:mm format' })
  checkInTime: string;

  @ApiProperty({
    example: '12:00',
    description: "Standard check-out time, local to the hotel (HH:mm, 24-hour)",
  })
  @IsString({ message: 'Check-out time must be a string' })
  @Matches(LOCAL_TIME_REGEX, { message: 'Check-out time must be in HH:mm format' })
  checkOutTime: string;
}
