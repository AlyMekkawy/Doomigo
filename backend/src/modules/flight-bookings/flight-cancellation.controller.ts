import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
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
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CancelFlightDto } from './dto/cancel-flight.dto';
import { FlightCheckoutService } from './flight-checkout.service';
import type { FlightCancellationResult } from './flight-checkout.service';

// FLT-06: the airline cancels a flight. Served by flight-bookings (under /flights, as
// hotel-bookings serves /hotels/search) because cancelling a flight cancels its bookings, which
// this module owns; the flights module never reaches bookings.
@ApiTags('flights')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@Controller('flights')
export class FlightCancellationController {
  constructor(private readonly checkout: FlightCheckoutService) {}

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.AIRLINE_MODERATOR)
  @ApiBody({ type: CancelFlightDto })
  @ApiOperation({
    summary: 'Cancel a Scheduled flight of your airline (FLT-06)',
    description:
      'Needs { confirm: true }. The flight becomes CANCELLED and leaves search and booking at once. Each Confirmed booking on it becomes CANCELLED (cancelledBy AIRLINE) with a 100% refund through Stripe (PAY-03); each Pending Payment booking becomes EXPIRED (GEN-11) and its seat holds are released. A round trip is cancelled as a whole, so its other flight gets its seats back. Every passenger gets a FLIGHT_CANCELLED notification (also emailed) with the reason, and refunds send their own REFUND_ISSUED notification. Bookings that cannot be settled at once are finished by the every-minute sweep.',
  })
  @ApiParam({ name: 'id', description: 'Flight id' })
  @ApiOkResponse({
    description:
      'Returns { flight, cancelledBookings, expiredBookings }: flight is the FlightResponse (status CANCELLED; the same shape as POST /api/flights, without the airline, airport and policy details of GET /api/flights/:id); the counts are the bookings this request settled.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: confirm is not true, reason not a string or over 500 characters, or an unknown field.',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: not an airline moderator, not assigned to an airline, or the flight belongs to another airline.',
  })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: unknown or malformed id.' })
  @ApiConflictResponse({
    description:
      'INVALID_STATE_TRANSITION: the flight is already Cancelled, or it has departed (FLT-30).',
  })
  cancel(
    @Param('id') id: string,
    @Body() dto: CancelFlightDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<FlightCancellationResult> {
    return this.checkout.cancelFlight(id, user.id, dto.reason ?? null);
  }
}
