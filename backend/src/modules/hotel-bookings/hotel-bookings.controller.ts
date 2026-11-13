import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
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
  MAX_ROOMS_PER_RESERVATION,
} from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { EmailVerifiedGuard } from '../auth/guards/email-verified.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AcceptPoliciesDto } from './dto/accept-policies.dto';
import { CreateHotelBookingDto } from './dto/create-hotel-booking.dto';
import { HotelCheckoutService } from './hotel-checkout.service';
import type {
  HotelReservationPoliciesView,
  HotelReservationView,
} from './hotel-checkout.service';

const POLICY = `{ checkInTime, checkOutTime, timeZone, houseRules, cancellationPolicy: { version, updatedAt, refundable, tiers: [{ minHoursBefore, refundPercent, flatFeeMinor }], description } }`;
const VIEW = `{ id, status, bookingReference, confirmedAt, paymentStatus, policyAcceptedAt, policies: ${POLICY} | null, holdExpiresAt, createdAt, hotel: { id, name }, checkInDate, checkOutDate, nightCount, guestCount, rooms: [{ roomId, roomNumber, roomType, maxOccupancy, adults, childAges, pricePerNightMinor, nights: [{ localDate, priceMinor }], subtotalMinor }], price: { currency, totalMinor } }`;
const POLICIES_VIEW = `{ reservationId, hotel: { id, name }, checkInTime, checkOutTime, timeZone, houseRules, cancellationPolicy, accepted, policyAcceptedAt }`;

// HTL-16 (book rooms in one reservation) and HTL-18 (hold them for payment). Booking is for
// travelers; moderators and admins are rejected by RolesGuard.
@ApiTags('hotel-bookings')
@Controller('hotel-bookings')
export class HotelBookingsController {
  constructor(private readonly checkout: HotelCheckoutService) {}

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
  @ApiCreatedResponse({ description: `Returns ${VIEW}.` })
  @ApiBadRequestResponse({
    description: `VALIDATION_FAILED: a malformed id, invalid dates, check-out not after check-in, check-in in the past in the hotel's time zone, no room or more than ${MAX_ROOMS_PER_RESERVATION}, a room twice, no adult, a room with no guest or over its maximum occupancy, a child age outside 0-${MAX_CHILD_AGE}, or an unknown field.`,
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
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

  @Get(':id/policies')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: "The hotel's policies to accept before paying (PAY-02)",
    description:
      "The hotel's cancellation policy, check-in/check-out times (in the hotel's time zone) and house rules. Once accepted, the snapshot that was accepted; before that, the hotel's current policies.",
  })
  @ApiParam({ name: 'id', description: 'Reservation id' })
  @ApiOkResponse({ description: `Returns ${POLICIES_VIEW}.` })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: only travelers have hotel reservations.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown, malformed, or someone else's reservation (ACC-11), or the hotel was deactivated (ACC-15).",
  })
  getPolicies(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<HotelReservationPoliciesView> {
    return this.checkout.getPolicies(current.id, id);
  }

  @Post(':id/accept-policies')
  @HttpCode(HttpStatus.OK)
  // ACC-02: part of booking, so a verified email is required.
  @UseGuards(JwtAuthGuard, RolesGuard, EmailVerifiedGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: "Accept the hotel's policies (PAY-02)",
    description:
      "The acceptance checkbox: stores the hotel's current policies on the reservation with the acceptance time. Payment (POST /api/payments) is blocked until this is done. Only for your Pending Payment reservation inside its hold; accepting again returns the stored acceptance unchanged.",
  })
  @ApiParam({ name: 'id', description: 'Reservation id' })
  @ApiOkResponse({ description: `Returns ${POLICIES_VIEW}.` })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED: accepted is not true, or an unknown field.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description:
      'EMAIL_NOT_VERIFIED: the email is not verified yet (ACC-02). FORBIDDEN: only travelers have hotel reservations.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown, malformed, or someone else's reservation (ACC-11), or the hotel was deactivated (ACC-15).",
  })
  @ApiConflictResponse({
    description:
      'INVALID_STATE_TRANSITION: the reservation is not Pending Payment. HOLD_EXPIRED: its hold has ended. CONFLICT: the hotel has no cancellation policy, so it cannot be paid for.',
  })
  acceptPolicies(
    @Param('id') id: string,
    @Body() _dto: AcceptPoliciesDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<HotelReservationPoliciesView> {
    return this.checkout.acceptPolicies(current.id, id);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary:
      'One of your hotel reservations; the confirmation page once paid (HTL-18, HTL-17)',
    description:
      'A Pending Payment reservation whose hold has ended is expired first, so it is never shown as payable. After the payment is verified (Stripe webhook) the reservation is CONFIRMED with its bookingReference, confirmedAt and the accepted policies: what the confirmation page shows (poll this after paying).',
  })
  @ApiParam({ name: 'id', description: 'Reservation id' })
  @ApiOkResponse({ description: `Returns ${VIEW}.` })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: only travelers have hotel reservations.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown, malformed, or someone else's reservation (ACC-11).",
  })
  findOne(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<HotelReservationView> {
    return this.checkout.getForUser(current.id, id);
  }
}
