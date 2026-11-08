import { ApiProperty } from '@nestjs/swagger';
import { IsMongoId, ValidateIf } from 'class-validator';

export class AttachItineraryDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Itinerary id to attach, or null to detach the current one.',
  })
  @ValidateIf((_object, value) => value !== null)
  @IsMongoId()
  itineraryId: string | null;
}
