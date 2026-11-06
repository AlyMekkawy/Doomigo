import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsString, ValidateIf } from 'class-validator';

import { AvailabilityStatus } from '../hotels.enums';
import { CreateRoomAvailabilityDto } from './create-room-availability.dto';

const SETTABLE_STATUSES = [
  AvailabilityStatus.BLOCKED,
  AvailabilityStatus.AVAILABLE,
] as const;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class UpdateRoomAvailabilityDto extends CreateRoomAvailabilityDto {
  @ApiProperty({
    enum: SETTABLE_STATUSES,
    description: 'BLOCKED blocks the range; AVAILABLE unblocks it',
  })
  @IsIn(SETTABLE_STATUSES, { message: 'Status must be BLOCKED or AVAILABLE' })
  status: (typeof SETTABLE_STATUSES)[number];

  @ApiPropertyOptional({
    example: 'Maintenance',
    description: 'Why the nights are blocked; only allowed with status BLOCKED',
  })
  @Transform(trim)
  @ValidateIf((_object, value) => value !== undefined)
  @IsString({ message: 'Blocked reason must be a string' })
  @IsNotEmpty({ message: 'Blocked reason cannot be blank' })
  blockedReason?: string;
}
