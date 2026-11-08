import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { CabinClass } from '../../../common/enums/shared.enums';
import { FlightStatus } from '../flights.enums';

export class CabinFaresResponseDto {
  @ApiProperty({ example: 25000 })
  adultMinor: number;

  @ApiProperty({ example: 25000 })
  childMinor: number;

  @ApiProperty({ example: 2500 })
  infantMinor: number;
}

export class CabinInventoryResponseDto {
  @ApiProperty({ example: '672d2427a1b2c3d4e5f6a7b8' })
  _id: string;

  @ApiProperty({ enum: CabinClass, example: CabinClass.ECONOMY })
  cabinClass: CabinClass;

  @ApiProperty({ example: 180 })
  capacity: number;

  @ApiProperty({ example: 180 })
  seatsAvailable: number;

  @ApiProperty({ example: 0 })
  heldCount: number;

  @ApiProperty({ example: 0 })
  confirmedCount: number;

  @ApiProperty({ example: 25000 })
  priceMinor: number;

  @ApiProperty({ type: CabinFaresResponseDto })
  fares: CabinFaresResponseDto;

  @ApiProperty({ example: 'USD' })
  currency: string;

  @ApiProperty({ example: 1 })
  freeBagCount: number;

  @ApiProperty({ example: 23 })
  maxWeightKgPerBag: number;
}

export class FlightResponseDto {
  @ApiProperty({ example: '672d2427a1b2c3d4e5f6a7b8' })
  _id: string;

  @ApiProperty({ example: '672d2427a1b2c3d4e5f6a7b8' })
  airlineId: string;

  @ApiProperty({ example: 'MS777' })
  flightNumber: string;

  @ApiProperty({ example: 'CAI' })
  originAirportId: string;

  @ApiProperty({ example: 'LHR' })
  destinationAirportId: string;

  @ApiProperty({ example: '2026-11-20T10:00' })
  departureLocal: string;

  @ApiProperty({ example: '2026-11-20T14:30' })
  arrivalLocal: string;

  @ApiProperty({ example: '2026-11-20' })
  departureLocalDate: string;

  @ApiProperty({ example: '2026-11-20T08:00:00.000Z' })
  departureUtc: Date;

  @ApiProperty({ example: '2026-11-20T14:30:00.000Z' })
  arrivalUtc: Date;

  @ApiProperty({ enum: FlightStatus, example: FlightStatus.SCHEDULED })
  status: FlightStatus;

  @ApiProperty({ type: [CabinInventoryResponseDto] })
  cabins: CabinInventoryResponseDto[];

  @ApiPropertyOptional({ example: null, nullable: true })
  cancelledAt?: Date | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  cancellationReason?: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  lastScheduleChangeAt?: Date | null;

  @ApiPropertyOptional()
  createdAt?: Date;

  @ApiPropertyOptional()
  updatedAt?: Date;
}
