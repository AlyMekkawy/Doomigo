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
  MAX_REVIEW_RATING,
  MAX_ROOMS_PER_RESERVATION,
  MIN_REVIEW_RATING,
} from '../../config/business.constants';
import { HotelsService } from '../hotels/hotels.service';
import type { HotelSearchResult } from '../hotels/hotels.service';
import { SearchHotelsQueryDto } from './dto/search-hotels-query.dto';

// HTL-11, HTL-12. Registered before HotelDetailsController (GET /hotels/:id) in this module, so
// "search" is never read as a hotel id.
@ApiTags('hotels')
@Controller('hotels')
export class HotelSearchController {
  constructor(private readonly hotelsService: HotelsService) {}

  @Get('search')
  @ApiOperation({
    summary:
      'Search hotels by city or country, dates, guests and rooms; filter by price per night and rating, sort by name, price or rating (HTL-11, HTL-12)',
    description:
      'Public (guests and registered users). Lists active hotels in the city (cityId) or country (countryCode) that have at least `rooms` rooms free for every night from checkInDate up to checkOutDate (not blocked, booked or held by an unexpired hold; active and not deleted), whose combined maximum occupancy covers `guests`. ' +
      "HTL-12: each result's pricePerNightMinor is the current price per night of its cheapest room free for the whole stay. minPriceMinor / maxPriceMinor keep hotels whose price is within the bounds (inclusive; either may be sent alone). minRating keeps rated hotels whose average rating is at least that; hotels without ratings are left out. sortBy is NAME (default), PRICE or RATING (unrated hotels count as 0); sortOrder is ASC (default) or DESC; ties go by name. " +
      'Open a result with GET /api/hotels/:id?checkInDate&checkOutDate to see its free rooms (HTL-15).',
  })
  @ApiOkResponse({
    description:
      'Returns { items: [{ id, name, address, cityId, countryCode, starRating, amenities, image, checkInTime, checkOutTime, avgRating, reviewCount, freeRoomCount, pricePerNightMinor, currency }], page, limit, total }. total counts the hotels left after every filter. An empty items list means no hotels found.',
  })
  @ApiBadRequestResponse({
    description: `VALIDATION_FAILED: neither or both of cityId and countryCode, an unknown city or country, invalid dates, check-out not after check-in, check-in already past in every time zone (a hotel where it has passed locally is just left out), guests not 1-${MAX_GUESTS_PER_SEARCH}, rooms not 1-${MAX_ROOMS_PER_RESERVATION} or more than guests, a price bound that is not a whole number from 0 to MAX_AMOUNT_MINOR, maxPriceMinor below minPriceMinor (reported on maxPriceMinor), minRating not a number from ${MIN_REVIEW_RATING} to ${MAX_REVIEW_RATING}, an unknown sortBy or sortOrder, invalid page or limit, or an unknown query parameter.`,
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
      minPriceMinor: query.minPriceMinor,
      maxPriceMinor: query.maxPriceMinor,
      minRating: query.minRating,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
    });
  }
}
