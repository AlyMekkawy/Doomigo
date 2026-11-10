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
import { EmailVerifiedGuard } from '../auth/guards/email-verified.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CreateFlightHoldDto } from './dto/create-flight-hold.dto';
import { FlightHoldsService } from './flight-holds.service';
import type { FlightHoldView } from './flight-holds.service';

// FLT-22: holding seats is the first step of booking a flight (SCHEMA.md §5.3 flow).
@ApiTags('flight-bookings')
@Controller('flight-bookings')
export class FlightHoldsController {
  constructor(private readonly flightHoldsService: FlightHoldsService) {}

  @Post('hold')
  @HttpCode(HttpStatus.CREATED)
  // ACC-02: creating a hold requires a verified email.
  @UseGuards(JwtAuthGuard, RolesGuard, EmailVerifiedGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary:
      'Hold seats on one flight, or on both flights of a round trip (FLT-22)',
    description: `Reserves the seats of every item atomically, only if enough remain, for ${FLIGHT_HOLD_MINUTES} minutes; if one item cannot be reserved, nothing is. The seat count is adults + children (lap infants take no seat). An unpaid hold expires and its seats are released.`,
  })
  @ApiCreatedResponse({
    description:
      'Returns { id, tripType, items: [{ direction, flightId, cabinId, cabinClass, seatCount }], passengerCounts, status: "ACTIVE", expiresAt }.',
  })
  @ApiBadRequestResponse({
    description: `VALIDATION_FAILED: items that do not match tripType, a malformed id, more than ${MAX_PASSENGERS_PER_BOOKING} passengers or more infants than adults, an unknown field, or a round trip whose return does not go back the same way after the outbound arrives.`,
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description:
      'EMAIL_NOT_VERIFIED: the email is not verified yet (ACC-02). FORBIDDEN: only travelers book flights.',
  })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: an unknown flight (or one whose airline is deactivated), or a cabin that is not on that flight.',
  })
  @ApiConflictResponse({
    description:
      'INSUFFICIENT_INVENTORY: not enough seats left, or the flight is no longer Scheduled or has departed. Nothing is held.',
  })
  createHold(
    @Body() dto: CreateFlightHoldDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<FlightHoldView> {
    return this.flightHoldsService.createHold(current.id, dto);
  }
}
