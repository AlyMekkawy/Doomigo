import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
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
import { CreateReviewDto } from './dto/create-review.dto';
import { UpdateReviewDto } from './dto/update-review.dto';
import { HotelBookingsService } from './hotel-bookings.service';
import type { OwnReviewView } from './hotel-bookings.service';

const VIEW =
  '{ id, reservationId, hotelId, rating, text, createdAt, editedAt }';
const NOT_FOUND =
  "NOT_FOUND: unknown, malformed or someone else's reservation (ACC-11), or no review of it yet.";

// HTL-23: one rating (and optional review) per Completed reservation, by its guest. Travelers
// only; moderators and admins are rejected by RolesGuard.
@ApiTags('hotel-reviews')
@Controller('hotel-bookings/:id/review')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.TRAVELER)
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@ApiParam({ name: 'id', description: 'Reservation id' })
@ApiUnauthorizedResponse({ description: 'No valid session.' })
@ApiForbiddenResponse({
  description: 'FORBIDDEN: only travelers review their stays.',
})
export class HotelReviewsController {
  constructor(private readonly hotelBookingsService: HotelBookingsService) {}

  @Get()
  @ApiOperation({ summary: 'Your review of this stay (HTL-23)' })
  @ApiOkResponse({ description: `Returns ${VIEW}.` })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  get(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<OwnReviewView> {
    return this.hotelBookingsService.getOwnReview(current.id, id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Rate and review a completed stay (HTL-23)',
    description: `One rating (1-5) and an optional written review (at most ${MAX_REVIEW_TEXT_LENGTH} characters) per Completed reservation, however many rooms it had. A Confirmed reservation becomes Completed once its check-out time on the check-out date (hotel's time zone) has passed. The hotel's average rating and rating count are recalculated.`,
  })
  @ApiCreatedResponse({ description: `Returns ${VIEW}.` })
  @ApiBadRequestResponse({
    description: `VALIDATION_FAILED: rating not a whole number from 1 to 5, text not a string or over ${MAX_REVIEW_TEXT_LENGTH} characters, or an unknown field.`,
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown, malformed or someone else's reservation (ACC-11).",
  })
  @ApiConflictResponse({
    description:
      'NOT_ELIGIBLE_FOR_REVIEW: the stay is not completed (not confirmed, cancelled, or check-out not passed yet). ALREADY_REVIEWED: this reservation already has your review; edit or delete it.',
  })
  create(
    @Param('id') id: string,
    @Body() dto: CreateReviewDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<OwnReviewView> {
    return this.hotelBookingsService.createReview(current.id, id, dto);
  }

  @Patch()
  @ApiOperation({
    summary: 'Edit your review (HTL-23)',
    description:
      "Change the rating, the text, or both; text null (or empty) removes the written review and keeps the rating. The hotel's average rating is recalculated.",
  })
  @ApiOkResponse({ description: `Returns ${VIEW}.` })
  @ApiBadRequestResponse({
    description: `VALIDATION_FAILED: no field sent, rating not a whole number from 1 to 5, text over ${MAX_REVIEW_TEXT_LENGTH} characters, or an unknown field.`,
  })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateReviewDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<OwnReviewView> {
    return this.hotelBookingsService.updateReview(current.id, id, dto);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete your review (HTL-23)',
    description:
      "Removes your rating and review; the hotel's average rating is recalculated. You can review the stay again afterwards.",
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  remove(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<void> {
    return this.hotelBookingsService.deleteReview(current.id, id);
  }
}
