import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { GetHotelDetailsQueryDto } from './dto/get-hotel-details-query.dto';
import { HotelBookingsService } from './hotel-bookings.service';
import type { HotelDetailsWithReviews } from './hotel-bookings.service';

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
    description:
      'Returns the hotel with houseRules, cancellationPolicy (or null), reviews as { items: [{ id, rating, text, authorName, createdAt, editedAt, replies: [{ id, text, createdAt }] }], page, limit, total } newest first (replies: the hotel replies, oldest first, HTL-26) (authorName is "Deleted user" for a deactivated reviewer, ACC-12), and availableRooms: null without dates, otherwise rooms free for every night of the stay with { nightCount, totalMinor, nights: [{ localDate, priceMinor }] }.',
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
}
