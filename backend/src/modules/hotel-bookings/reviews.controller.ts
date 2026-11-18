import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { Role } from '../../common/enums/shared.enums';
import {
  ACCESS_COOKIE_NAME,
  MAX_REVIEW_TEXT_LENGTH,
} from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { UpdateReviewDto } from './dto/update-review.dto';
import {
  HotelBookingsService,
  REVIEW_VIEW_DOC,
} from './hotel-bookings.service';
import type { ReviewView } from './hotel-bookings.service';

// HTL-23: "... and later edit or delete it". A review is submitted on its reservation
// (POST /api/hotel-bookings/:id/review); these routes change or remove it by its own id.
@ApiTags('reviews')
@Controller('reviews')
export class ReviewsController {
  constructor(private readonly hotelBookings: HotelBookingsService) {}

  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'Edit your review of a stay (HTL-23)',
    description:
      "Change the rating, the written review, or both. A null or empty review removes the text and keeps the rating. editedAt is set, and the hotel's average rating is recalculated in the same transaction.",
  })
  @ApiParam({ name: 'id', description: 'Review id' })
  @ApiOkResponse({ description: `Returns ${REVIEW_VIEW_DOC}.` })
  @ApiBadRequestResponse({
    description: `VALIDATION_FAILED: neither rating nor text given, rating not a whole number from 1 to 5, the review not a string or over ${MAX_REVIEW_TEXT_LENGTH} characters, or an unknown field.`,
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: the review belongs to another user, a moderator hid it (it can still be deleted), or the caller is not a traveler.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown or malformed id, or another user's hidden review.",
  })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateReviewDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ReviewView> {
    if (dto.rating === undefined && dto.text === undefined) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: { body: ['Provide at least one of rating or text'] },
      });
    }
    return this.hotelBookings.updateReview(current.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'Delete your review of a stay (HTL-23)',
    description:
      "Permanent, also for a review a moderator hid. The hotel's average rating is recalculated and the review's open reports are resolved in the same transaction. The reservation can then be reviewed again.",
  })
  @ApiParam({ name: 'id', description: 'Review id' })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: the review belongs to another user, or the caller is not a traveler.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown or malformed id, already deleted, or another user's hidden review.",
  })
  async remove(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<void> {
    await this.hotelBookings.deleteReview(current.id, id);
  }
}
