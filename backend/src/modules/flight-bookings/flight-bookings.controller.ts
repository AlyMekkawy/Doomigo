import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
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
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { Role } from '../../common/enums/shared.enums';
import {
  ACCESS_COOKIE_NAME,
  FLIGHT_HOLD_MINUTES,
  MAX_PASSENGERS_PER_BOOKING,
} from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CreateFlightHoldDto } from './dto/create-flight-hold.dto';
import { FlightBookingsService } from './flight-bookings.service';
import type { FlightHoldView } from './flight-bookings.service';

@ApiTags('flight-bookings')
@Controller('flight-bookings')
export class FlightBookingsController {
  constructor(private readonly flightBookingsService: FlightBookingsService) {}

  @Post('hold')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: `Reserve seats for ${FLIGHT_HOLD_MINUTES} minutes while paying (FLT-22)`,
    description:
      'Atomically reserves adults + children seats (infants take none) in the chosen cabin of every leg, only if enough remain, and creates an ACTIVE hold. A round trip is held as a whole or not at all. Concurrent requests never take more seats than are available. An unpaid hold expires after the hold period: its seats are released and a linked Pending Payment booking becomes Expired.',
  })
  @ApiCreatedResponse({
    description:
      'Returns { id, tripType, items: [{ direction, flightId, cabinId, cabinClass, seatCount }], passengerCounts, status: ACTIVE, expiresAt, createdAt }.',
  })
  @ApiBadRequestResponse({
    description: `VALIDATION_FAILED: unknown field, bad id, items not matching tripType (ONE_WAY: one OUTBOUND; ROUND_TRIP: one OUTBOUND and one RETURN), no adult, more infants than adults, more than ${MAX_PASSENGERS_PER_BOOKING} passengers, or a return flight that does not reverse the outbound route or departs before it arrives.`,
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: only travelers book flights.',
  })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: the flight does not exist, its airline is inactive, or the cabin is not on that flight.',
  })
  @ApiConflictResponse({
    description:
      'INSUFFICIENT_INVENTORY: not enough seats remain, or the flight is no longer Scheduled or has departed. Nothing is held.',
  })
  createHold(
    @Body() dto: CreateFlightHoldDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<FlightHoldView> {
    return this.flightBookingsService.createHold(current.id, dto);
  }
}
