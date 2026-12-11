import {
  BadRequestException,
  Body,
  Controller,
  Delete,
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
  MAX_REPLIES_PER_REVIEW,
  MAX_REVIEW_REPLY_LENGTH,
  MAX_REVIEW_TEXT_LENGTH,
} from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CreateReviewReplyDto } from './dto/create-review-reply.dto';
import { UpdateReviewDto } from './dto/update-review.dto';
import {
  HotelBookingsService,
  REVIEW_VIEW_DOC,
} from './hotel-bookings.service';
import type {
  CreatedReviewReplyView,
  ReviewView,
} from './hotel-bookings.service';

// HTL-23: "... and later edit or delete it". A review is submitted on its reservation
// (POST /api/hotel-bookings/:id/review); these routes change or remove it by its own id.
// HTL-26: the review's hotel moderator replies to it.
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
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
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
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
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

  @Post(':id/reply')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.HOTEL_MODERATOR)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'Reply to a review of your hotel (HTL-26)',
    description: `Only a moderator of the hotel the review is about, while the hotel is active. Each call adds one reply (trimmed, 1-${MAX_REVIEW_REPLY_LENGTH} characters) to the review's thread, at most ${MAX_REPLIES_PER_REVIEW} per review. Replies are shown under the review, oldest first, on GET /api/hotels/:id and to its author, as the hotel's (the moderator is not named). They do not change the rating. The reviewer gets an in-app REVIEW_REPLIED notification.`,
  })
  @ApiParam({ name: 'id', description: 'Review id' })
  @ApiCreatedResponse({
    description: `Returns { id, reviewId, hotelId, text, createdAt }.`,
  })
  @ApiBadRequestResponse({
    description: `VALIDATION_FAILED: text missing, not a string, empty after trimming, over ${MAX_REVIEW_REPLY_LENGTH} characters, or an unknown field.`,
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
  @ApiForbiddenResponse({
    description:
      "FORBIDDEN: the review is about another hotel than the moderator's, or the caller is not a hotel moderator.",
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown or malformed id, a review hidden by an admin (GEN-10), or the moderator's hotel is deactivated (ACC-15).",
  })
  @ApiConflictResponse({
    description: `REPLY_LIMIT_REACHED: the review already has ${MAX_REPLIES_PER_REVIEW} replies.`,
  })
  reply(
    @Param('id') id: string,
    @Body() dto: CreateReviewReplyDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<CreatedReviewReplyView> {
    return this.hotelBookings.replyToReview(current.id, id, dto);
  }
}
