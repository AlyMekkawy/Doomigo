import { ApiProperty, PickType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, Min } from 'class-validator';

import { SearchHotelsQueryDto } from '../../hotel-bookings/dto/search-hotels-query.dto';

// ITN-25: GET /api/itineraries/:id/hotels. The city and the dates come from the picked
// city group, never from the client; guests, rooms and paging follow HTL-11.
export class SearchItineraryHotelsQueryDto extends PickType(
  SearchHotelsQueryDto,
  ['guests', 'rooms', 'page', 'limit'] as const,
) {
  @ApiProperty({
    minimum: 1,
    example: 1,
    description:
      "Day number of the first day of the city group to search (the group's fromDay in GET /api/itineraries/:id cityGroups).",
  })
  @Type(() => Number)
  @IsInt({ message: 'fromDay must be a whole number' })
  @Min(1, { message: 'fromDay must be at least 1' })
  fromDay: number;
}
