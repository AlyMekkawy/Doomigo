import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { GetHotelDetailsQueryDto } from './dto/get-hotel-details-query.dto';
import {
  HOTEL_REVIEW_DOC,
  HotelBookingsService,
} from './hotel-bookings.service';
import type {
  HotelDetailsWithReviews,
  HotelReviewsPage,
} from './hotel-bookings.service';

@ApiTags('hotels')
@Controller('hotels')
export class HotelDetailsController {
  constructor(private readonly hotelBookingsService: HotelBookingsService) {}

  @Get(':id')
  @ApiOperation({
    summary:
      'Hotel details: profile, photos, amenities, times, cancellation policy, rating and reviews, and available rooms when dates are provided',
  })
  @ApiOkResponse({
    description: `Returns the hotel with houseRules, cancellationPolicy (or null), reviews as { items: [${HOTEL_REVIEW_DOC}], page, limit, total } newest first, and availableRooms: null without dates, otherwise one page of the rooms free for every night of the stay, { items: [{ ..., nightCount, totalMinor, nights: [{ localDate, priceMinor }] }], page, limit, total } (roomsPage / roomsLimit, 10 per page by default, GEN-05; page / limit page the reviews).`,
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: only one stay date, invalid dates, check-out not after check-in, check-in in the past, or invalid page or limit.',
  })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: malformed or unknown id, or an inactive hotel.',
  })
  getDetails(
    @Param('id') id: string,
    @Query() query: GetHotelDetailsQueryDto,
  ): Promise<HotelDetailsWithReviews> {
    return this.hotelBookingsService.getHotelDetails(id, query);
  }

  @Get(':id/reviews')
  @ApiOperation({
    summary:
      "A hotel's average rating, number of ratings and reviews, newest first (HTL-24)",
    description:
      "Public (guests and registered users). avgRating (one decimal; 0 with no ratings) and reviewCount are the hotel's stored stats, recalculated with every review written, edited or deleted (HTL-23). The reviews are the visible ones, newest first and paginated (GEN-05): a review hidden by an admin (GEN-10) is left out of both the list and the stats, so total equals reviewCount. A rating given without a written review has text null.",
  })
  @ApiParam({ name: 'id', description: 'Hotel id' })
  @ApiOkResponse({
    description: `Returns { hotelId, avgRating, reviewCount, items: [${HOTEL_REVIEW_DOC}], page, limit, total }.`,
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid page or limit, or an unknown query parameter.',
  })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: malformed or unknown id, or an inactive hotel.',
  })
  listReviews(
    @Param('id') id: string,
    @Query() query: PaginationQueryDto,
  ): Promise<HotelReviewsPage> {
    return this.hotelBookingsService.listHotelReviews(id, query);
  }
}
