import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import {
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
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { BookingPoliciesView } from './payment-booking-handler';
import { PaymentsService } from './payments.service';

const FLIGHT_VIEW =
  'FLIGHT: { bookingType, bookingId, status, holdExpiresAt, accepted, policyAcceptedAt, airlines: [{ airlineId, airlineName, cancellation: { refundable, tiers: [{ daysBeforeDeparture, refundPercent }] }, baggage: { extraBagPriceMinor, maxExtraBagsPerPassenger } }], freeBaggage: [{ direction, flightNumber, cabinClass, freeBagCount, maxWeightKgPerBag }] }';
const HOTEL_VIEW =
  'HOTEL: { bookingType, bookingId, status, holdExpiresAt, accepted, policyAcceptedAt, hotel: { id, name, checkInTime, checkOutTime, timeZone, houseRules, cancellation: { refundable, tiers: [{ daysBeforeCheckIn, refundPercent }] } } }';

// PAY-02: "Before payment, the system shall show the provider's policies (airline: cancellation
// and baggage policies; hotel: cancellation policy and check-in/check-out times) and require an
// acceptance checkbox. Payment is blocked until accepted, and acceptance is stored with a
// timestamp." The booking modules own the bookings; payments reaches them through their
// registered PaymentBookingHandler. Travelers only, and only their own bookings.
@ApiTags('bookings')
@Controller('bookings')
export class BookingPoliciesController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Get(':type/:id/policies')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: "The provider's policies to accept before payment (PAY-02)",
    description:
      "Airline: cancellation tiers and baggage (extra-bag price and maximum, and each flight's free allowance). Hotel: cancellation tiers and check-in/check-out times. They are the policies in force when the seats or rooms were held, so a later change by the provider never alters them. No tiers means non-refundable. accepted / policyAcceptedAt show whether the checkbox was ticked.",
  })
  @ApiParam({ name: 'type', enum: ['FLIGHT', 'HOTEL'] })
  @ApiParam({ name: 'id', description: 'Booking or reservation id' })
  @ApiOkResponse({ description: `Returns ${FLIGHT_VIEW} or ${HOTEL_VIEW}.` })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: only travelers book.' })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: an unknown type, or an unknown, malformed or someone else's booking (ACC-11).",
  })
  getPolicies(
    @Param('type') type: string,
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<BookingPoliciesView> {
    return this.paymentsService.getPolicies(type, id, current.id);
  }
}
