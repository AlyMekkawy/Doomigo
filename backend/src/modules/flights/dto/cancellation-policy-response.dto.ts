import { ApiProperty } from '@nestjs/swagger';

export class CancellationTierResponseDto {
  @ApiProperty({
    example: 7,
    description: 'Days before departure threshold (integer >= 0)',
  })
  daysBeforeDeparture: number;

  @ApiProperty({
    example: 50,
    description: 'Refund percentage (0-100%)',
  })
  refundPercent: number;
}

export class CancellationPolicyResponseDto {
  @ApiProperty({
    type: [CancellationTierResponseDto],
    description: 'Cancellation refund tiers sorted descending by threshold',
  })
  cancellationTiers: CancellationTierResponseDto[];

  @ApiProperty({
    example: 1,
    description: 'Policy version (starts at 1, +1 on each update)',
  })
  cancellationPolicyVersion: number;

  @ApiProperty({
    example: '2026-11-11T12:00:00.000Z',
    description: 'Timestamp when policy was last updated',
  })
  updatedAt: Date;
}
