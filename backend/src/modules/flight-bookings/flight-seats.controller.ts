import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { Role } from '../../common/enums/shared.enums';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { EmailVerifiedGuard } from '../auth/guards/email-verified.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { SelectSeatDto } from './dto/select-seat.dto';
import { FlightSeatsService } from './flight-seats.service';
import type { BookingSeatsView } from './flight-seats.service';

const SEATS_VIEW =
  "Returns { bookingId, status, segments: [{ direction, flightId, flightNumber, cabin: { id, cabinClass, capacity, seatLetters, rowCount }, takenSeats }], passengers: [{ id, fullName, passengerType, seats: [{ direction, seat }] }] }. The seat map of a cabin is generated: rows 1..rowCount, each with seatLetters, and the first `capacity` seats exist (the last row may be partial). takenSeats lists every seat someone holds in that cabin, this booking's included; the booking's own are in passengers[].seats.";

// FLT-28 (optional bonus, PDF §8.4): seat selection on the owner's flight booking. A separate
// controller so the FLT-19/21/22 booking controller is unchanged.
@ApiTags('flight-bookings')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@Controller('flight-bookings')
export class FlightSeatsController {
  constructor(private readonly seats: FlightSeatsService) {}

  @Get(':id/seats')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiOperation({
    summary: 'Seat maps of one of your flight bookings (FLT-28)',
    description:
      "For every flight of the booking: its cabin's seat map, the seats already taken, and each passenger's id and chosen seats (the ids PATCH /api/flight-bookings/:id/seat needs). Any status. A Pending Payment booking whose hold has ended is expired first.",
  })
  @ApiParam({ name: 'id', description: 'Booking id' })
  @ApiOkResponse({ description: SEATS_VIEW })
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
  getSeats(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<BookingSeatsView> {
    return this.seats.getSeats(current.id, id);
  }

  @Patch(':id/seat')
  @HttpCode(HttpStatus.OK)
  // ACC-02: choosing a seat holds it, like every hold, booking or payment.
  @UseGuards(JwtAuthGuard, RolesGuard, EmailVerifiedGuard)
  @Roles(Role.TRAVELER)
  @ApiOperation({
    summary:
      "Choose or change one passenger's seat on one flight of your booking (FLT-28)",
    description:
      "Allowed on a Pending Payment booking inside its hold or a Confirmed booking, before that flight departs; infants occupy no seat. The cabin is the booking's own. Changing a seat is atomic: the old seat is freed only if the new one is taken by this request; otherwise the passenger keeps the old seat. Choosing the current seat again changes nothing. Free of charge; seat counts are not affected.",
  })
  @ApiParam({ name: 'id', description: 'Booking id' })
  @ApiOkResponse({ description: `The updated seat maps. ${SEATS_VIEW}` })
  @ApiBadRequestResponse({
    description:
      "VALIDATION_FAILED: a malformed or missing passengerId, direction or seat, an unknown field, a direction the booking does not have (direction), an infant (passengerId), or a seat that is not in the cabin's seat map or is beyond its capacity (seat).",
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description:
      'EMAIL_NOT_VERIFIED: the email is not verified yet (ACC-02). FORBIDDEN: only travelers have flight bookings.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown, malformed, or someone else's booking (ACC-11), or a passenger who is not on this booking.",
  })
  @ApiConflictResponse({
    description:
      'SEAT_TAKEN: another passenger holds that seat. HOLD_EXPIRED: the Pending Payment hold has ended (the booking expired). INVALID_STATE_TRANSITION: the booking is Cancelled or Completed. FLIGHT_NOT_BOOKABLE: that flight is not Scheduled or has departed (FLT-30). CONFLICT: the booking was too busy; nothing changed, try again.',
  })
  selectSeat(
    @Param('id') id: string,
    @Body() dto: SelectSeatDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<BookingSeatsView> {
    return this.seats.selectSeat(current.id, id, dto);
  }
}
