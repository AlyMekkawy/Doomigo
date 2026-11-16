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
import { CreateHotelBookingDto } from './dto/create-hotel-booking.dto';
import { HotelCheckoutService } from './hotel-checkout.service';
import type { HotelReservationView } from './hotel-checkout.service';

const VIEW = `{ id, status, holdExpiresAt, createdAt, hotel: { id, name }, checkInDate, checkOutDate, nightCount, guestCount, rooms: [{ roomId, roomNumber, roomType, maxOccupancy, adults, childAges, pricePerNightMinor, nights: [{ localDate, priceMinor }], subtotalMinor }], price: { currency, totalMinor } }`;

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

  @Get(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'One of your hotel reservations (HTL-18)',
    description:
      'A Pending Payment reservation whose hold has ended is expired first, so it is never shown as payable.',
  })
  @ApiParam({ name: 'id', description: 'Reservation id' })
  @ApiOkResponse({
    description: `Returns ${VIEW}, plus bookingReference, confirmedAt, paymentStatus and refund: { id, amountMinor, currency, status: PENDING | REFUNDED | FAILED, reason, failureReason, createdAt, updatedAt } | null (PAY-03).`,
  })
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
