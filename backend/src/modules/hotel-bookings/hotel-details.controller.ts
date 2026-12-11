import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard';
import { GetHotelDetailsQueryDto } from './dto/get-hotel-details-query.dto';
import { ListHotelReviewsQueryDto } from './dto/list-hotel-reviews-query.dto';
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
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOperation({
    summary:
      'Hotel details: profile, photos, amenities, times, cancellation policy, rating and reviews, and available rooms when dates are provided',
    description:
      'No login required. GEN-10: a review hidden by an admin is left out of the reviews, except for admins (every hidden review) and its own reviewer, who see it flagged isHidden: true.',
  })
  @ApiOkResponse({
    description: `Returns the hotel (as POST /api/hotels returns it) with houseRules, cancellationPolicy: { version, updatedAt, refundable, tiers: [{ minHoursBefore, refundPercent, flatFeeMinor }], description } (or null; tiers in hours, unlike PUT /api/hotels/:id/policies), reviews as { items: [${HOTEL_REVIEW_DOC}], page, limit, total } newest first, and availableRooms: null without dates, otherwise one page of the rooms free for every night of the stay, { items: [same items as GET /api/hotels/:id/rooms/available], page, limit, total } (roomsPage / roomsLimit, 10 per page by default, GEN-05; page / limit page the reviews).`,
  })
  @ApiBadRequestResponse({
    description:
      "VALIDATION_FAILED: only one stay date, invalid dates, check-out not after check-in, check-in before today in the hotel's time zone, invalid page, limit, roomsPage or roomsLimit, or an unknown query parameter.",
  })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: malformed or unknown id, or an inactive hotel.',
  })
  getDetails(
    @Param('id') id: string,
    @Query() query: GetHotelDetailsQueryDto,
    @CurrentUser() viewer?: AuthenticatedUser,
  ): Promise<HotelDetailsWithReviews> {
    return this.hotelBookingsService.getHotelDetails(id, query, viewer);
  }

  @Get(':id/reviews')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOperation({
    summary:
      "A hotel's average rating, number of ratings and reviews, newest first (HTL-24)",
    description:
      "Public (guests and registered users; no login required). avgRating (one decimal; 0 with no ratings) and reviewCount are the hotel's stored stats, recalculated with every review written, edited or deleted (HTL-23). The reviews are the visible ones, newest first and paginated (GEN-05): a review hidden by an admin (GEN-10) is left out of both the list and the stats, so total equals reviewCount. GEN-10: admins also see every hidden review, and a reviewer their own, flagged isHidden: true (their total can then exceed reviewCount; the stats never count hidden reviews). A rating given without a written review has text null. HTL-26: unanswered=true keeps only the reviews the hotel has not replied to (total then counts those; avgRating and reviewCount stay the hotel's).",
  })
  @ApiParam({ name: 'id', description: 'Hotel id' })
  @ApiOkResponse({
    description: `Returns { hotelId, avgRating, reviewCount, items: [${HOTEL_REVIEW_DOC}], page, limit, total }.`,
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid page or limit, unanswered other than true or false, or an unknown query parameter.',
  })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: malformed or unknown id, or an inactive hotel.',
  })
  listReviews(
    @Param('id') id: string,
    @Query() query: ListHotelReviewsQueryDto,
    @CurrentUser() viewer?: AuthenticatedUser,
  ): Promise<HotelReviewsPage> {
    return this.hotelBookingsService.listHotelReviews(id, query, viewer);
  }
}
