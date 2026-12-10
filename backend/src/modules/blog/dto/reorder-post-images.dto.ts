import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsMongoId } from 'class-validator';

// BLG-10: PATCH /api/posts/:id/images/order. The first image is the story's thumbnail.
export class ReorderPostImagesDto {
  @ApiProperty({
    type: [String],
    description:
      "Each of the post's image ids once, in the order to show them; the first is the thumbnail.",
  })
  @IsArray({ message: 'imageIds must be a list' })
  @IsMongoId({ each: true, message: 'Each image id must be valid' })
  imageIds: string[];
}
