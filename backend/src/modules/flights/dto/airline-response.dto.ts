import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AirlineLogoDto {
  @ApiProperty({ example: '672d2427a1b2c3d4e5f6a7b8' })
  _id: string;

  @ApiProperty({ example: '/uploads/a1b2c3d4-e5f6.png' })
  url: string;

  @ApiProperty({ example: 'a1b2c3d4-e5f6.png' })
  storageKey: string;

  @ApiProperty({ example: 'image/png' })
  mimeType: string;

  @ApiProperty({ example: 102400 })
  sizeBytes: number;

  @ApiProperty({ example: '2026-11-08T10:00:00.000Z' })
  uploadedAt: Date;
}

export class AirlineResponseDto {
  @ApiProperty({ example: '672d2427a1b2c3d4e5f6a7b8' })
  _id: string;

  @ApiProperty({ example: 'EgyptAir' })
  name: string;

  @ApiProperty({ example: 'MS' })
  code: string;

  @ApiPropertyOptional({ example: 'Flag carrier of Egypt' })
  description?: string;

  @ApiPropertyOptional({ type: AirlineLogoDto, nullable: true })
  logo?: AirlineLogoDto | null;

  @ApiPropertyOptional({ nullable: true })
  baggagePolicy?: object | null;

  @ApiPropertyOptional({ nullable: true })
  cancellationPolicy?: object | null;

  @ApiProperty({ example: true })
  isActive: boolean;

  @ApiPropertyOptional()
  createdAt?: Date;

  @ApiPropertyOptional()
  updatedAt?: Date;
}
