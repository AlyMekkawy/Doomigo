import {
  Body,
  Controller,
  applyDecorators,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  StreamableFile,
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
  ApiProduces,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { Role } from '../../common/enums/shared.enums';
import {
  ACCESS_COOKIE_NAME,
  FLIGHT_HOLD_MINUTES,
  MAX_PASSENGERS_PER_BOOKING,
} from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { EmailVerifiedGuard } from '../auth/guards/email-verified.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CancelFlightBookingDto } from './dto/cancel-flight-booking.dto';
import { ChangeFlightDto, ChangeFlightQueryDto } from './dto/change-flight.dto';
import { FlightChangeService } from './flight-change.service';
import type {
  FlightChangeQuote,
  FlightChangeResult,
} from './flight-change.service';
import { FlightBookingRequestDto } from './dto/flight-booking-request.dto';
import { ListFlightBookingsQueryDto } from './dto/list-flight-bookings-query.dto';
import { FlightCheckoutService } from './flight-checkout.service';
import type {
  BookingSummary,
  BookingView,
  CancellationQuote,
  FlightBookingListItem,
} from './flight-checkout.service';

// FLT-27: why a change is refused, for the quote and the change.
const CHANGE_VALIDATION_ERRORS =
  "VALIDATION_FAILED: direction not OUTBOUND or RETURN or not on the booking (direction), a malformed flightId, or the new flight (flightId) is the current one, flies another route, has no cabin of the booking's class, breaks the round trip's order (the return must depart after the outbound arrives), would make a passenger another type by age on a new outbound date, or does not allow a passenger's extra bags (count over its airline's maximum, weight over its cabin's).";
const CHANGE_CONFLICTS =
  'INVALID_STATE_TRANSITION: the booking is not Confirmed. FLIGHT_DEPARTED: the flight being changed has departed. FLIGHT_CANCELLED_BY_AIRLINE: a flight of the booking was cancelled (refunded in full automatically). FLIGHT_NOT_BOOKABLE: the new flight is not Scheduled or has departed. INSUFFICIENT_INVENTORY: not enough seats left in that cabin.';

const REQUEST_ERRORS = `VALIDATION_FAILED: segments that do not match tripType, a malformed id, a missing or invalid passenger field (fullName, dateOfBirth, documentNumber, passengerType), a dateOfBirth in the future or after the departure date, a passengerType that does not match the age on the departure date, no adult, more infants than adults, more than ${MAX_PASSENGERS_PER_BOOKING} passengers, extra bags over the airline's maximum (FLT-08) or over the cabin's weight per bag (FLT-04), an extra-bags direction the trip does not have or listed twice for one passenger, a round trip whose return does not go back the same way after the outbound arrives, or an unknown field.`;

// FLT-19 (passenger details), FLT-21 (summary) and FLT-22 (proceed to payment). Booking is for
// travelers; moderators and admins are rejected by RolesGuard.
// FLT-22: POST /api/flight-bookings and POST /api/flight-bookings/hold share every guard, status
// code and Swagger text, so the two routes stay one operation.
const ProceedToPayment = (summary: string, alias: string) =>
  applyDecorators(
    HttpCode(HttpStatus.CREATED),
    // ACC-02: booking requires a verified email.
    UseGuards(JwtAuthGuard, RolesGuard, EmailVerifiedGuard),
    Roles(Role.TRAVELER),
    ApiCookieAuth(ACCESS_COOKIE_NAME),
    ApiOperation({
      summary,
      description: `Same body as the summary. In one transaction, reserves the seats of every flight only if enough remain (adults + children; infants take no seat) and creates the booking in PENDING_PAYMENT, held for ${FLIGHT_HOLD_MINUTES} minutes (never past the first departure). If any part fails, nothing is reserved. An unpaid booking becomes EXPIRED when its hold ends and its seats are released. ${alias}`,
    }),
    ApiCreatedResponse({
      description:
        'Returns the booking details, as GET /api/flight-bookings/:id: status PENDING_PAYMENT, holdExpiresAt set, every other booking field (reference, tickets, cancellation, refund, pendingChange) null, refunds [].',
    }),
    ApiBadRequestResponse({ description: REQUEST_ERRORS }),
    ApiUnauthorizedResponse({
      description:
        'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
    }),
    ApiForbiddenResponse({
      description:
        'EMAIL_NOT_VERIFIED: the email is not verified yet (ACC-02). FORBIDDEN: only travelers book flights.',
    }),
    ApiNotFoundResponse({
      description:
        'NOT_FOUND: an unknown flight (or one whose airline is deactivated, ACC-15), or a cabin that is not on that flight.',
    }),
    ApiConflictResponse({
      description:
        'INSUFFICIENT_INVENTORY: not enough seats left. FLIGHT_NOT_BOOKABLE: not Scheduled or departed (FLT-30). CONFLICT: the flight was too busy; nothing was booked, try again.',
    }),
  );

@ApiTags('flight-bookings')
@Controller('flight-bookings')
export class FlightBookingsController {
  constructor(
    private readonly checkout: FlightCheckoutService,
    // FLT-27: change one flight of a Confirmed booking.
    private readonly changes: FlightChangeService,
  ) {}

  @Post('summary')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary:
      'Booking summary before payment: flights, passengers, baggage, total (FLT-19, FLT-21)',
    description:
      'Validates the passengers (FLT-19) and prices the booking against the flights as they are now. Reserves nothing: the same body is then sent to POST /api/flight-bookings to proceed to payment.',
  })
  @ApiOkResponse({
    description:
      'Returns { tripType, segments: [{ direction, flight: { id, flightNumber, airline: { id, name, code }, originAirportId, destinationAirportId, departure, arrival }, cabin: { id, cabinClass } }], passengers: [{ fullName, passengerType, dateOfBirth, documentNumber, extraBags: [{ direction, count, weightKgPerBag }] }], passengerCounts: { adults, children, infants }, price: { currency, lines: [{ kind: FARE | EXTRA_BAG, direction, passengerType (FARE only), unitMinor, quantity, totalMinor }], totalMinor } }. departure/arrival are { utc, local, timeZone, utcOffset } (GEN-06).',
  })
  @ApiBadRequestResponse({ description: REQUEST_ERRORS })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: only travelers book flights.',
  })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: an unknown flight (or one whose airline is deactivated, ACC-15), or a cabin that is not on that flight.',
  })
  @ApiConflictResponse({
    description:
      'FLIGHT_NOT_BOOKABLE: the flight is not Scheduled or has departed (FLT-30). INSUFFICIENT_INVENTORY: not enough seats left right now.',
  })
  summary(@Body() dto: FlightBookingRequestDto): Promise<BookingSummary> {
    return this.checkout.summary(dto);
  }

  @Post()
  @ProceedToPayment(
    'Proceed to payment: reserve the seats and create the Pending Payment booking (FLT-22; the passengers and summary of FLT-19, FLT-21)',
    'The same operation as POST /api/flight-bookings/hold.',
  )
  book(
    @Body() dto: FlightBookingRequestDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<BookingView> {
    return this.checkout.book(current.id, dto);
  }

  // Project Description §8.4: POST /api/flight-bookings/hold (FLT-22). The same operation as
  // POST /api/flight-bookings, through one service call, so the two can never diverge. A static
  // segment, so it never clashes with the :id routes (all of which have two segments).
  @Post('hold')
  @ProceedToPayment(
    'Hold the seats: create the Pending Payment booking (FLT-22)',
    'The same operation as POST /api/flight-bookings.',
  )
  hold(
    @Body() dto: FlightBookingRequestDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<BookingView> {
    return this.checkout.book(current.id, dto);
  }

  // FLT-25: declared before GET :id, so the list is not read as an id.
  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary:
      'Your flight bookings, by group: Upcoming, Past, Cancelled (FLT-25)',
    description:
      'One group per request, paginated (GEN-05). Only booked bookings are listed; Pending Payment and Expired never are (open one with GET /api/flight-bookings/:id). A flight counts as flown once its departure time has passed (FLT-30). UPCOMING (default): Confirmed with a flight still to depart (a round trip whose return is ahead included), soonest departure first. PAST: Completed, or Confirmed with every flight departed, latest first. CANCELLED: most recently cancelled first. Open a booking in full with GET /api/flight-bookings/:id.',
  })
  @ApiOkResponse({
    description:
      "Returns { items: [{ id, status, bookingReference, tripType, segments: [{ direction, flight: { id, flightNumber, airline: { id, name, code }, originAirportId, destinationAirportId, departure, arrival }, cabin: { id, cabinClass } }], passengers: [{ fullName, passengerType }], passengerCounts, price: { currency, totalMinor }, createdAt, confirmedAt, cancelledAt }], page, limit, total }. departure / arrival are { utc, local, timeZone, utcOffset } in each airport's local time (GEN-06).",
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: an unknown group, a page or limit out of range, or an unknown field.',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: only travelers have flight bookings.',
  })
  list(
    @Query() query: ListFlightBookingsQueryDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<Paginated<FlightBookingListItem>> {
    return this.checkout.listForUser(current.id, query);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  // ACC-11: the owner, or an admin (who may view all bookings, ACC-17), read only.
  @Roles(Role.TRAVELER, Role.ADMIN)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary:
      'One of your flight bookings, in full; an admin may open any booking (FLT-22; FLT-25 "open full details"; ACC-11, ACC-17)',
    description:
      'A traveler sees only their own bookings; an admin may open any booking, read only (the same view). A Pending Payment booking whose hold has ended is expired first, so it is never shown as payable.',
  })
  @ApiParam({ name: 'id', description: 'Booking id' })
  @ApiOkResponse({
    description:
      'Returns the summary plus { id, status, holdExpiresAt, createdAt, bookingReference, confirmedAt, paymentStatus, passengers[].ticketNumber, cancelledAt, cancelledBy: USER | AIRLINE | ADMIN | SYSTEM, cancellationReason, refundDueMinor (all null unless Cancelled; FLT-06), refund: { id, amountMinor, currency, status: PENDING | REFUNDED | FAILED, reason, failureReason, createdAt, updatedAt } | null (the latest; PAY-03), refunds: the same objects, newest first, pendingChange: a FLT-27 change waiting for payment (as change in PATCH /api/flight-bookings/:id/change-flight) | null }.',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description:
      "FORBIDDEN: a moderator (they see their own airline's bookings through FLT-29 instead).",
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown, malformed, or (for a traveler) someone else's booking (ACC-11).",
  })
  findOne(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<BookingView> {
    return current.role === Role.ADMIN
      ? this.checkout.getForAdmin(id)
      : this.checkout.getForUser(current.id, id);
  }

  @Get(':id/cancellation')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'What cancelling your booking would refund (FLT-26)',
    description:
      "Read only. The refund cancelling now would give: the outbound airline's cancellation tiers as they were when the seats were held (FLT-09, FLT-12(a)), applied to the whole amount paid by the hours left before the outbound departure (the flight's current time). cancellable is false, with a reason, when the booking is not Confirmed (NOT_CONFIRMED), a flight of it was cancelled by the airline (FLIGHT_CANCELLED: refunded in full automatically) or the outbound has departed (DEPARTED). Send the refundMinor shown to POST /api/flight-bookings/:id/cancel.",
  })
  @ApiParam({ name: 'id', description: 'Booking id' })
  @ApiOkResponse({
    description:
      'Returns { bookingId, cancellable, reason: null | NOT_CONFIRMED | DEPARTED | FLIGHT_CANCELLED, paidMinor, currency, refundMinor, refundPercent, flatFeeMinor, hoursBeforeDeparture, policy: { airlineId, airlineName, refundable, tiers: [{ daysBeforeDeparture, refundPercent, flatFeeMinor }] } }.',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: only travelers have flight bookings.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown, malformed, or someone else's booking (ACC-11).",
  })
  cancellationQuote(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<CancellationQuote> {
    return this.checkout.getCancellationQuote(current.id, id);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiBody({ type: CancelFlightBookingDto })
  @ApiOperation({
    summary: 'Cancel your Confirmed flight booking (FLT-26)',
    description:
      'Needs { confirm: true, expectedRefundMinor } with the amount shown by GET /api/flight-bookings/:id/cancellation. The booking becomes CANCELLED (cancelledBy USER) as a whole, its seats return to inventory on every flight, its seat choices are released, and the refund is created and sent through Stripe (PAY-03; none when it is 0). A BOOKING_CANCELLED notification is sent (also emailed), even with no refund; the refund sends its own REFUND_ISSUED. Returns the booking details.',
  })
  @ApiParam({ name: 'id', description: 'Booking id' })
  @ApiOkResponse({
    description:
      'Returns the booking details, as GET /api/flight-bookings/:id: status CANCELLED, cancelledBy USER, refundDueMinor, refund, refunds.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: confirm is not true, expectedRefundMinor missing or not a whole number >= 0, or an unknown field.',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: only travelers have flight bookings.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown, malformed, or someone else's booking (ACC-11).",
  })
  @ApiConflictResponse({
    description:
      'REFUND_CHANGED: the refund differs from expectedRefundMinor (new quote in details), nothing cancelled. FLIGHT_DEPARTED: the outbound has departed. FLIGHT_CANCELLED_BY_AIRLINE: refunded in full automatically. INVALID_STATE_TRANSITION: not Confirmed.',
  })
  cancel(
    @Param('id') id: string,
    @Body() dto: CancelFlightBookingDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<BookingView> {
    return this.checkout.cancelByUser(current.id, id, dto.expectedRefundMinor);
  }

  @Get(':id/change-flight')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'What changing one flight of your booking would cost (FLT-27)',
    description:
      "Read only. Prices the new flight as a new booking of that flight (its cabin's fares now, and its airline's extra-bag price for the bags you have on it) and returns the difference with what that flight cost you: > 0 is paid via Stripe, < 0 is refunded. The new flight must fly the same route, have the same cabin class and enough seats; any date or airline. When the airline changes, its cancellation and baggage policies are in `policies` and must be accepted with the change. Send differenceMinor to PATCH /api/flight-bookings/:id/change-flight.",
  })
  @ApiParam({ name: 'id', description: 'Booking id' })
  @ApiOkResponse({
    description:
      'Returns { bookingId, direction, from, to: { ...flight, seatsAvailable }, oldLegMinor, newLegMinor, differenceMinor, newTotalMinor, currency, airlineChanged, policies: { airlineId, airlineName, cancellation: { refundable, tiers }, baggage: { extraBagPriceMinor, maxExtraBagsPerPassenger } } | null, pendingChange }. from/to are { direction, flight: { id, flightNumber, airline, originAirportId, destinationAirportId, departure, arrival }, cabin } (GEN-06 times).',
  })
  @ApiBadRequestResponse({ description: CHANGE_VALIDATION_ERRORS })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: only travelers have flight bookings.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown, malformed, or someone else's booking (ACC-11); an unknown new flight or one whose airline is deactivated (ACC-15).",
  })
  @ApiConflictResponse({ description: CHANGE_CONFLICTS })
  changeQuote(
    @Param('id') id: string,
    @Query() query: ChangeFlightQueryDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<FlightChangeQuote> {
    return this.changes.quote(current.id, id, query.direction, query.flightId);
  }

  @Patch(':id/change-flight')
  @UseGuards(JwtAuthGuard, RolesGuard, EmailVerifiedGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiBody({ type: ChangeFlightDto })
  @ApiOperation({
    summary:
      "Change a Confirmed booking's date or flight, same route and cabin (FLT-27)",
    description: `Needs { direction, flightId, expectedDifferenceMinor } with the differenceMinor shown by GET /api/flight-bookings/:id/change-flight, and acceptPolicies: true when the airline changes (PAY-02). The seats on the new flight are reserved only if enough remain (subject to seat availability). The same or a lower fare: applied at once; a lower fare is refunded through Stripe (PAY-03). A higher fare: the new seats are held for ${FLIGHT_HOLD_MINUTES} minutes and the change waits for payment: pay change.amountDueMinor with POST /api/payments { bookingType: FLIGHT_CHANGE, bookingId: change.id }; the verified payment applies it, and an unpaid hold is released with the booking unchanged. A new change replaces one still waiting for payment. Applying a change returns the old flight's seats to inventory and frees the seats chosen on it (FLT-28); the booking stays Confirmed with the same reference and tickets. A BOOKING_CHANGED notification is sent.`,
  })
  @ApiParam({ name: 'id', description: 'Booking id' })
  @ApiOkResponse({
    description:
      'Returns { change: { id, bookingId, status: APPLIED | PENDING_PAYMENT, direction, flight, differenceMinor, amountDueMinor, refundMinor, currency, holdExpiresAt, paymentStatus, appliedAt, createdAt }, booking } with the booking details as GET /api/flight-bookings/:id (already changed unless the change waits for payment, then in booking.pendingChange).',
  })
  @ApiBadRequestResponse({
    description: `${CHANGE_VALIDATION_ERRORS} Also expectedDifferenceMinor missing or not a whole number, acceptPolicies not a boolean, or an unknown field.`,
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: only travelers have flight bookings. EMAIL_NOT_VERIFIED (ACC-02).',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown, malformed, or someone else's booking (ACC-11); an unknown new flight or one whose airline is deactivated (ACC-15).",
  })
  @ApiConflictResponse({
    description: `${CHANGE_CONFLICTS} INVALID_STATE_TRANSITION also when the booking changed while the request ran (cancelled, completed or changed again). PRICE_CHANGED: the difference is not expectedDifferenceMinor (new quote in details.quote), nothing changed. POLICIES_NOT_ACCEPTED: another airline without acceptPolicies: true. CONFLICT: the flight was busy; nothing changed, retry.`,
  })
  change(
    @Param('id') id: string,
    @Body() dto: ChangeFlightDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<FlightChangeResult> {
    return this.changes.change(current.id, id, dto);
  }

  @Get(':id/e-ticket')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @Header('Cache-Control', 'no-store')
  @ApiProduces('application/pdf')
  @ApiOperation({
    summary:
      'Download the e-ticket of a confirmed or completed flight booking (FLT-23, GEN-11)',
    description:
      'The PDF shows the booking reference, every flight with its local departure and arrival times (GEN-06), and each passenger with their ticket number, document, seat (FLT-28) and extra bags, and the total paid. Built on each request from the booking as it is now (its flight times follow FLT-05 schedule changes and FLT-27 flight changes); never stored.',
  })
  @ApiParam({ name: 'id', description: 'Booking id' })
  @ApiOkResponse({
    description:
      'The PDF (application/pdf), as an attachment named e-ticket-<reference>.pdf.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: only travelers have flight bookings.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown, malformed, or someone else's booking (ACC-11).",
  })
  @ApiConflictResponse({
    description:
      'INVALID_STATE_TRANSITION: the booking is not Confirmed or Completed (pending payment, expired or cancelled: no e-ticket).',
  })
  async eTicket(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<StreamableFile> {
    const { fileName, pdf } = await this.checkout.getETicket(current.id, id);
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `attachment; filename="${fileName}"`,
      length: pdf.length,
    });
  }
}
