import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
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
  HOTEL_HOLD_MINUTES,
  MAX_CHILD_AGE,
  MAX_GUESTS_PER_SEARCH,
  MAX_REVIEW_TEXT_LENGTH,
  MAX_ROOMS_PER_RESERVATION,
} from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { EmailVerifiedGuard } from '../auth/guards/email-verified.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { Paginated } from '../../common/dto/pagination-query.dto';
import { CancelHotelBookingDto } from './dto/cancel-hotel-booking.dto';
import { CreateHotelBookingDto } from './dto/create-hotel-booking.dto';
import { CreateReviewDto } from './dto/create-review.dto';
import { ListHotelBookingsQueryDto } from './dto/list-hotel-bookings-query.dto';
import {
  HotelBookingsService,
  REVIEW_VIEW_DOC,
} from './hotel-bookings.service';
import type { ReviewView } from './hotel-bookings.service';
import { HotelCheckoutService } from './hotel-checkout.service';
import type {
  HotelCancellationQuote,
  HotelReservationSummary,
  HotelReservationView,
} from './hotel-checkout.service';

const VIEW = `{ id, status, holdExpiresAt, createdAt, hotel: { id, name }, checkInDate, checkOutDate, nightCount, guestCount, rooms: [{ roomId, roomNumber, roomType, maxOccupancy, adults, childAges, pricePerNightMinor, nights: [{ localDate, priceMinor }], subtotalMinor }], price: { currency, totalMinor } }`;

const SUMMARY = `{ id, status, bookingReference, hotel: { id, name }, rooms: [{ roomId, roomNumber, roomType, adults, childAges }], checkInDate, checkOutDate, nightCount, guestCount, price: { currency, totalMinor }, createdAt, cancelledAt }`;

// HTL-16 (book rooms in one reservation), HTL-18 (hold them for payment) and HTL-20 (view your
// reservations). Booking is for travelers; moderators and admins are rejected by RolesGuard.
@ApiTags('hotel-bookings')
@Controller('hotel-bookings')
export class HotelBookingsController {
  constructor(
    private readonly checkout: HotelCheckoutService,
    private readonly hotelBookings: HotelBookingsService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  // ACC-02: booking requires a verified email.
  @UseGuards(JwtAuthGuard, RolesGuard, EmailVerifiedGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary:
      'Proceed to payment: hold the rooms as one Pending Payment reservation (HTL-16, HTL-18)',
    description: `Books one or more rooms of one hotel for the same dates, each with its guests (adults, and each child's age 0-${MAX_CHILD_AGE}); at least one adult per reservation and no room over its maximum occupancy. In one transaction, holds every night of every room for ${HOTEL_HOLD_MINUTES} minutes and creates the reservation in PENDING_PAYMENT. If any room is blocked, booked or held by an unexpired hold on any night (or is not bookable), nothing is held. The total is the sum over rooms of nights x the room's price now. An unpaid reservation becomes EXPIRED when its hold ends and its rooms are released.`,
  })
  @ApiCreatedResponse({
    description: `Returns ${VIEW}, plus the other fields of GET /api/hotel-bookings/:id (bookingReference, confirmedAt, paymentStatus, refund, review, cancelledAt, cancelledBy, cancellationReason, refundDueMinor), all null at this point.`,
  })
  @ApiBadRequestResponse({
    description: `VALIDATION_FAILED: a malformed id, invalid dates, check-out not after check-in, check-in in the past in the hotel's time zone, no room or more than ${MAX_ROOMS_PER_RESERVATION}, a room twice, no adult, adults or childAges over ${MAX_GUESTS_PER_SEARCH} in a room, a room with no guest or over its maximum occupancy, a child age outside 0-${MAX_CHILD_AGE}, or an unknown field.`,
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
  @ApiForbiddenResponse({
    description:
      'EMAIL_NOT_VERIFIED: the email is not verified yet (ACC-02). FORBIDDEN: only travelers book hotels.',
  })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: an unknown or deactivated hotel (ACC-15), or a room that is not in this hotel.',
  })
  @ApiConflictResponse({
    description:
      'ROOMS_UNAVAILABLE: a room is not free on every night (blocked, booked, held by an unexpired hold, or no availability) or is deactivated; nothing was held. CONFLICT: the hotel was too busy; nothing was held, try again.',
  })
  book(
    @Body() dto: CreateHotelBookingDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<HotelReservationView> {
    return this.checkout.book(current.id, dto);
  }

  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary:
      'Your hotel reservations, by group: Upcoming, Past, Cancelled (HTL-20)',
    description:
      "One group per request, paginated (GEN-05). Only booked reservations are listed; Pending Payment and Expired never are (open one with GET /api/hotel-bookings/:id). Dates are compared with today in the hotel's time zone. UPCOMING: Confirmed and check-out today or later (a stay in progress included), soonest check-in first. PAST: Completed, or Confirmed with check-out before today, latest check-out first. CANCELLED: most recently cancelled first. Open a reservation's full details with GET /api/hotel-bookings/:id.",
  })
  @ApiOkResponse({
    description: `Returns { items: [${SUMMARY}], page, limit, total }.`,
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: an unknown group, a page or limit out of range, or an unknown field.',
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: only travelers have hotel reservations.',
  })
  list(
    @Query() query: ListHotelBookingsQueryDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<Paginated<HotelReservationSummary>> {
    return this.checkout.listForUser(current.id, query);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  // ACC-11: the owner, or an admin (who may view all bookings, ACC-17), read only.
  @Roles(Role.TRAVELER, Role.ADMIN)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary:
      'One of your hotel reservations, in full; an admin may open any reservation (HTL-18; HTL-20 "open full details"; ACC-11, ACC-17)',
    description:
      'A traveler sees only their own reservations; an admin may open any reservation, read only (the same view). A Pending Payment reservation whose hold has ended is expired first, so it is never shown as payable.',
  })
  @ApiParam({ name: 'id', description: 'Reservation id' })
  @ApiOkResponse({
    description: `Returns ${VIEW}, plus bookingReference, confirmedAt, paymentStatus, cancelledAt, cancelledBy: USER | HOTEL | ADMIN | SYSTEM, cancellationReason, refundDueMinor (all null unless Cancelled; HTL-21), refund: { id, amountMinor, currency, status: PENDING | REFUNDED | FAILED, reason, failureReason, createdAt, updatedAt } | null (PAY-03), and review: ${REVIEW_VIEW_DOC} | null (HTL-23; edit or delete it with PATCH / DELETE /api/reviews/:id).`,
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
  @ApiForbiddenResponse({
    description:
      "FORBIDDEN: a moderator (they see their own hotel's reservations through HTL-22 instead).",
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown, malformed, or (for a traveler) someone else's reservation (ACC-11).",
  })
  findOne(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<HotelReservationView> {
    return current.role === Role.ADMIN
      ? this.checkout.getForAdmin(id)
      : this.checkout.getForUser(current.id, id);
  }

  @Post(':id/review')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'Rate and review a completed stay (HTL-23)',
    description: `One rating (1-5) and an optional written review (at most ${MAX_REVIEW_TEXT_LENGTH} characters) per Completed reservation, however many rooms it has. A reservation is Completed once its check-out time has passed in the hotel's time zone (GEN-11). The hotel's average rating and number of ratings are recalculated in the same transaction. Edit or delete the review later with PATCH / DELETE /api/reviews/:id.`,
  })
  @ApiParam({ name: 'id', description: 'Reservation id' })
  @ApiCreatedResponse({ description: `Returns ${REVIEW_VIEW_DOC}.` })
  @ApiBadRequestResponse({
    description: `VALIDATION_FAILED: rating missing or not a whole number from 1 to 5, the review not a string or over ${MAX_REVIEW_TEXT_LENGTH} characters, or an unknown field.`,
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: only travelers review their stays.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown, malformed, or someone else's reservation (ACC-11).",
  })
  @ApiConflictResponse({
    description:
      'RESERVATION_NOT_COMPLETED: the reservation is not Completed (pending payment, expired, confirmed with check-out still ahead, or cancelled). REVIEW_ALREADY_EXISTS: this reservation already has a review; edit or delete it instead.',
  })
  review(
    @Param('id') id: string,
    @Body() dto: CreateReviewDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ReviewView> {
    return this.hotelBookings.createReview(current.id, id, dto);
  }

  @Get(':id/cancellation')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'What cancelling your reservation would refund (HTL-21)',
    description:
      "Read only. The refund cancelling now would give: the hotel's cancellation tiers (HTL-10) as they were when the rooms were held, applied to the full total paid by the hours left before check-in (the check-in date at the hotel's check-in time, in its time zone). cancellable is false, with a reason, when the reservation is not Confirmed (NOT_CONFIRMED) or the check-in date has come in the hotel's time zone (CHECK_IN_REACHED). Send the refundMinor shown to POST /api/hotel-bookings/:id/cancel.",
  })
  @ApiParam({ name: 'id', description: 'Reservation id' })
  @ApiOkResponse({
    description:
      'Returns { bookingId, cancellable, reason: null | NOT_CONFIRMED | CHECK_IN_REACHED, paidMinor, currency, refundMinor, refundPercent, flatFeeMinor, hoursBeforeCheckIn, policy: { hotelId, hotelName, refundable, tiers: [{ daysBeforeCheckIn, refundPercent, flatFeeMinor }] } }.',
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: only travelers have hotel reservations.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown, malformed, or someone else's reservation (ACC-11).",
  })
  cancellationQuote(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<HotelCancellationQuote> {
    return this.checkout.getCancellationQuote(current.id, id);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiBody({ type: CancelHotelBookingDto })
  @ApiOperation({
    summary: 'Cancel your Confirmed hotel reservation (HTL-21)',
    description:
      "Needs { confirm: true, expectedRefundMinor } with the amount shown by GET /api/hotel-bookings/:id/cancellation. Only before the check-in date (in the hotel's time zone). The reservation becomes CANCELLED (cancelledBy USER) as a whole (partial cancellation is not supported), every night of every room is released, and the refund is created and sent through Stripe (PAY-03; none when it is 0). A BOOKING_CANCELLED notification is sent (also emailed), even with no refund; the refund sends its own REFUND_ISSUED. Returns the reservation details.",
  })
  @ApiParam({ name: 'id', description: 'Reservation id' })
  @ApiOkResponse({
    description:
      'Returns the reservation details, as GET /api/hotel-bookings/:id: status CANCELLED, cancelledAt, cancelledBy USER, refundDueMinor, refund.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: confirm is not true, expectedRefundMinor missing or not a whole number >= 0, or an unknown field.',
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: only travelers have hotel reservations.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown, malformed, or someone else's reservation (ACC-11).",
  })
  @ApiConflictResponse({
    description:
      'REFUND_CHANGED: the refund differs from expectedRefundMinor (new quote in details), nothing cancelled. CHECK_IN_REACHED: the check-in date has come. INVALID_STATE_TRANSITION: not Confirmed (pending payment, expired, completed or already cancelled).',
  })
  cancel(
    @Param('id') id: string,
    @Body() dto: CancelHotelBookingDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<HotelReservationView> {
    return this.checkout.cancelByUser(current.id, id, dto.expectedRefundMinor);
  }
}
