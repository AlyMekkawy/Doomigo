import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsString } from 'class-validator';

import { FavouriteTargetType } from '../favourites.enums';

// BON-02: DELETE /api/favourites/:targetType/:targetId. An id that is not saved (or is
// malformed) is simply not in the list, so it is not validated here.
export class RemoveFavouriteParamsDto {
  @ApiProperty({ enum: FavouriteTargetType })
  @IsEnum(FavouriteTargetType, {
    message: 'targetType must be HOTEL or ITINERARY',
  })
  targetType: FavouriteTargetType;

  @ApiProperty()
  @IsString()
  targetId: string;
}
