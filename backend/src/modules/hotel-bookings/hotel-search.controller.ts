import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import {
  MAX_GUESTS_PER_SEARCH,
  MAX_ROOMS_PER_RESERVATION,
} from '../../config/business.constants';
import { HotelsService } from '../hotels/hotels.service';
import type { HotelSearchResult } from '../hotels/hotels.service';
import { SearchHotelsQueryDto } from './dto/search-hotels-query.dto';

// HTL-11. Registered before HotelDetailsController (GET /hotels/:id) in this module, so
// "search" is never read as a hotel id.
@ApiTags('hotels')
@Controller('hotels')
export class HotelSearchController {
  constructor(private readonly hotelsService: HotelsService) {}

  @Get('search')
  @ApiOperation({
    summary:
      'Search hotels by city or country, dates, guests and rooms (HTL-11)',
    description:
      'Public (guests and registered users). Lists active hotels in the city (cityId) or country (countryCode) that have at least `rooms` rooms free for every night from checkInDate up to checkOutDate (not blocked, booked or held by an unexpired hold; active and not deleted), whose combined maximum occupancy covers `guests`. Sorted by name. Open a result with GET /api/hotels/:id?checkInDate&checkOutDate to see its free rooms (HTL-15).',
  })
  @ApiOkResponse({
    description:
      'Returns { items: [{ id, name, address, cityId, countryCode, starRating, amenities, image, checkInTime, checkOutTime, avgRating, reviewCount, freeRoomCount }], page, limit, total }. An empty items list means no hotels found.',
  })
  @ApiBadRequestResponse({
    description: `VALIDATION_FAILED: neither or both of cityId and countryCode, an unknown city or country, invalid dates, check-out not after check-in, check-in in the past, guests not 1-${MAX_GUESTS_PER_SEARCH}, rooms not 1-${MAX_ROOMS_PER_RESERVATION} or more than guests, or invalid page or limit.`,
  })
  search(
    @Query() query: SearchHotelsQueryDto,
  ): Promise<Paginated<HotelSearchResult>> {
    return this.hotelsService.searchHotels({
      cityId: query.cityId,
      countryCode: query.countryCode,
      checkInDate: query.checkInDate,
      checkOutDate: query.checkOutDate,
      guests: query.guests,
      rooms: query.rooms,
      page: query.page,
      limit: query.limit,
    });
  }
}
