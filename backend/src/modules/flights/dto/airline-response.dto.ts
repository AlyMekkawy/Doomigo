import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AirlineLogoDto {
  @ApiProperty({ example: '672d2427a1b2c3d4e5f6a7b8' })
  id: string;

  @ApiProperty({ example: '/uploads/a1b2c3d4-e5f6.png' })
  url: string;

  @ApiProperty({ enum: ['image/jpeg', 'image/png'], example: 'image/png' })
  mimeType: string;

  @ApiProperty({ example: 102400 })
  sizeBytes: number;

  @ApiProperty({ example: '2026-11-08T10:00:00.000Z' })
  uploadedAt: Date;
}

// FLT-01: the airline profile (name, code, logo).
export class AirlineResponseDto {
  @ApiProperty({ example: '672d2427a1b2c3d4e5f6a7b8' })
  id: string;

  @ApiProperty({ example: 'EgyptAir' })
  name: string;

  @ApiProperty({ example: 'MS', description: '2 characters, uppercase' })
  code: string;

  @ApiPropertyOptional({ example: 'Flag carrier of Egypt', nullable: true })
  description: string | null;

  @ApiPropertyOptional({ type: AirlineLogoDto, nullable: true })
  logo: AirlineLogoDto | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}
