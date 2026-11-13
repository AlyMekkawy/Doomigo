import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { FavouriteTargetType } from '../favourites.enums';

// BON-02: GET /api/favourites.
export class ListFavouritesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: FavouriteTargetType })
  @IsOptional()
  @IsEnum(FavouriteTargetType, {
    message: 'type must be HOTEL or ITINERARY',
  })
  type?: FavouriteTargetType;
}
