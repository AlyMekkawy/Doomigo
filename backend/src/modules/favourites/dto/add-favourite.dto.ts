import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsString } from 'class-validator';

import { FavouriteTargetType } from '../favourites.enums';

// BON-02: POST /api/favourites.
export class AddFavouriteDto {
  @ApiProperty({ enum: FavouriteTargetType })
  @IsEnum(FavouriteTargetType, {
    message: 'targetType must be HOTEL or ITINERARY',
  })
  targetType: FavouriteTargetType;

  @ApiProperty({ description: 'Id of the hotel or the public itinerary.' })
  @IsString({ message: 'targetId must be a string' })
  targetId: string;
}
