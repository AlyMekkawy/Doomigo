import { ApiProperty } from '@nestjs/swagger';

export class BaggagePolicyResponseDto {
  @ApiProperty({
    example: 5000,
    description: 'Price per extra bag in booking currency minor units (> 0)',
  })
  priceMinor: number;

  @ApiProperty({
    example: 3,
    description: 'Maximum extra bags allowed per passenger (>= 0)',
  })
  maxExtraBagsPerPassenger: number;

  @ApiProperty({
    example: 1,
    description: 'Policy version (starts at 1, +1 on each update)',
  })
  version: number;

  @ApiProperty({
    example: '2026-11-11T12:00:00.000Z',
    description: 'Timestamp when policy was last updated',
  })
  updatedAt: Date;
}
