import { ApiProperty } from '@nestjs/swagger';
import { IsDefined, IsMongoId, ValidateIf } from 'class-validator';

// BLG-13 (Project Description §8.9): PATCH /api/posts/:id/itinerary. The field is required: an id
// links the itinerary, null unlinks it (the same rule as itineraryId on PATCH /api/posts/:id).
export class LinkPostItineraryDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: '6650f1c2a1b2c3d4e5f60718',
    description:
      'The itinerary to attach: one of your own, or a PUBLIC one whose owner is active. null detaches it.',
  })
  @IsDefined({ message: 'itineraryId is required (an id, or null to detach)' })
  @ValidateIf((_object, value) => value !== null)
  @IsMongoId({ message: 'itineraryId must be a valid id' })
  itineraryId: string | null;
}
