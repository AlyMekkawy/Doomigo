import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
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
import { GetAvailabilityQueryDto } from './dto/get-availability-query.dto';
import { HotelBookingsService } from './hotel-bookings.service';
import type { HotelAvailabilityView } from './hotel-bookings.service';

// Served here because the reservation references shown belong to this module.
@ApiTags('hotels')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@Controller('hotels')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.HOTEL_MODERATOR)
export class HotelAvailabilityController {
  constructor(private readonly hotelBookingsService: HotelBookingsService) {}

  @Get(':id/availability')
  @ApiOperation({
    summary: "View each room's status for a date range (HTL-08)",
  })
  @ApiOkResponse({
    description:
      'Returns { hotelId, startDate, endDate, roomTypes, items: [{ roomId, roomNumber, roomType, nights: [{ localDate, status, reservationReference, blockedReason }] }], page, limit, total }: one page of rooms (rows, in room-number order; page and limit, 10 by default, GEN-05), each with every night of the range. roomType limits the rows (and total) to that type; roomTypes lists every type of the active rooms of the hotel. status is AVAILABLE, BOOKED (reservationReference set once the reservation is confirmed, null while its payment is pending) or BLOCKED (blockedReason). Both end dates are included; dates with no availability defined are omitted; deactivated and deleted rooms are not listed.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: missing or invalid date, endDate before startDate, more than 366 nights, roomType over 100 characters, invalid page or limit, or an unknown query parameter.',
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not a hotel moderator, or the hotel is not the one assigned to them.',
  })
  @ApiNotFoundResponse({
    description: "NOT_FOUND: the moderator's assigned hotel is inactive.",
  })
  viewAvailability(
    @Param('id') id: string,
    @CurrentUser() moderator: AuthenticatedUser,
    @Query() query: GetAvailabilityQueryDto,
  ): Promise<HotelAvailabilityView> {
    return this.hotelBookingsService.viewAvailability(id, moderator.id, query);
  }
}
