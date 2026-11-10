import { ApiProperty } from '@nestjs/swagger';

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
  id: string;

  @ApiProperty({ enum: CabinClass, example: CabinClass.ECONOMY })
  cabinClass: CabinClass;

  @ApiProperty({ example: 180 })
  capacity: number;

  @ApiProperty({ example: 180 })
  seatsAvailable: number;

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
  id: string;

  @ApiProperty({ example: '672d2427a1b2c3d4e5f6a7b8' })
  airlineId: string;

  @ApiProperty({ example: 'MS777' })
  flightNumber: string;

  @ApiProperty({ example: 'CAI' })
  originAirportId: string;

  @ApiProperty({ example: 'LHR' })
  destinationAirportId: string;

  @ApiProperty({
    example: '2026-11-20T10:00',
    description:
      'Departure as the origin airport clock shows it, in originTimeZone (FLT-03, GEN-06)',
  })
  departureLocal: string;

  @ApiProperty({
    example: '2026-11-20T14:30',
    description:
      'Arrival as the destination airport clock shows it, in destinationTimeZone (FLT-03, GEN-06)',
  })
  arrivalLocal: string;

  @ApiProperty({
    example: 'Africa/Cairo',
    description: "The origin airport's IANA time zone (FLT-02, GEN-06)",
  })
  originTimeZone: string;

  @ApiProperty({
    example: 'Europe/London',
    description: "The destination airport's IANA time zone (FLT-02, GEN-06)",
  })
  destinationTimeZone: string;

  @ApiProperty({
    example: '+02:00',
    description:
      "originTimeZone's UTC offset at the departure (±HH:mm); departureLocal + this offset is departureUtc (GEN-06)",
  })
  departureUtcOffset: string;

  @ApiProperty({
    example: '+00:00',
    description:
      "destinationTimeZone's UTC offset at the arrival (±HH:mm); arrivalLocal + this offset is arrivalUtc (GEN-06)",
  })
  arrivalUtcOffset: string;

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

  @ApiProperty({ example: null, nullable: true })
  lastScheduleChangeAt: Date | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}
