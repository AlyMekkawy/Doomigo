import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsMongoId,
  IsOptional,
  Max,
  Min,
  ValidateBy,
  ValidateNested,
} from 'class-validator';

import {
  MAX_CHILD_AGE,
  MAX_GUESTS_PER_SEARCH,
  MAX_ROOMS_PER_RESERVATION,
} from '../../../config/business.constants';
import { IsAfterCheckIn, IsCalendarDate } from './get-hotel-details-query.dto';

// HTL-16: the guests assigned to one room. Each room's guests (adults + children) must fit its
// maximum occupancy; that is checked against the room on the server.
export class BookingRoomDto {
  @ApiProperty({ description: 'Room id (from the free rooms, HTL-15)' })
  @IsMongoId({ message: 'roomId must be a valid id' })
  roomId: string;

  @ApiProperty({
    minimum: 0,
    maximum: MAX_GUESTS_PER_SEARCH,
    example: 2,
    description:
      'Adults in this room; at least one adult across the reservation',
  })
  @IsInt({ message: 'adults must be a whole number' })
  @Min(0, { message: 'adults must not be negative' })
  @Max(MAX_GUESTS_PER_SEARCH)
  adults: number;

  @ApiPropertyOptional({
    type: [Number],
    default: [],
    example: [7],
    maxItems: MAX_GUESTS_PER_SEARCH,
    description: `The age of each child in this room (whole numbers 0-${MAX_CHILD_AGE})`,
  })
  @IsOptional()
  @IsArray({ message: 'childAges must be a list' })
  @ArrayMaxSize(MAX_GUESTS_PER_SEARCH)
  @IsInt({ each: true, message: 'each child age must be a whole number' })
  @Min(0, { each: true, message: 'a child age must be at least 0' })
  @Max(MAX_CHILD_AGE, {
    each: true,
    message: `a child age must be at most ${MAX_CHILD_AGE}`,
  })
  childAges?: number[];
}

const IsDistinctRooms = () =>
  ValidateBy({
    name: 'isDistinctRooms',
    validator: {
      validate: (value: unknown) => {
        if (!Array.isArray(value)) return true;
        const ids = value.map(
          (room: { roomId?: unknown } | null) => room?.roomId,
        );
        return new Set(ids).size === ids.length;
      },
      defaultMessage: () => 'Each room can be booked only once per reservation',
    },
  });

const HasAnAdult = () =>
  ValidateBy({
    name: 'hasAnAdult',
    validator: {
      validate: (value: unknown) => {
        if (!Array.isArray(value)) return true;
        const adults = value.map(
          (room: { adults?: unknown } | null) => room?.adults,
        );
        // Malformed counts are reported on the room itself.
        if (!adults.every((count) => Number.isInteger(count))) return true;
        return (adults as number[]).some((count) => count >= 1);
      },
      defaultMessage: () => 'At least one adult is required per reservation',
    },
  });

// HTL-16 / HTL-18: "book one or more available rooms in the same hotel for the same dates in
// one reservation". Prices are never sent; the server computes them.
export class CreateHotelBookingDto {
  @ApiProperty({ description: 'Hotel id' })
  @IsMongoId({ message: 'hotelId must be a valid id' })
  hotelId: string;

  @ApiProperty({
    format: 'date',
    example: '2026-12-01',
    description:
      "First night of the stay (YYYY-MM-DD), not in the past in the hotel's time zone.",
  })
  @IsCalendarDate()
  checkInDate: string;

  @ApiProperty({
    format: 'date',
    example: '2026-12-03',
    description:
      'Departure date (YYYY-MM-DD), after checkInDate; that night is not part of the stay.',
  })
  @IsCalendarDate()
  @IsAfterCheckIn()
  checkOutDate: string;

  @ApiProperty({
    type: [BookingRoomDto],
    description: `1 to ${MAX_ROOMS_PER_RESERVATION} different rooms of the hotel, each with its guests; at least one adult in total.`,
  })
  @IsArray({ message: 'rooms must be a list' })
  @ArrayMinSize(1, { message: 'At least one room is required' })
  @ArrayMaxSize(MAX_ROOMS_PER_RESERVATION, {
    message: `At most ${MAX_ROOMS_PER_RESERVATION} rooms per reservation`,
  })
  @ValidateNested({ each: true })
  @Type(() => BookingRoomDto)
  @IsDistinctRooms()
  @HasAnAdult()
  rooms: BookingRoomDto[];
}
