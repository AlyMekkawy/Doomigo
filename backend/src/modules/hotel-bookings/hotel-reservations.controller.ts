import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { Role } from '../../common/enums/shared.enums';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ListHotelReservationsQueryDto } from './dto/list-hotel-reservations-query.dto';
import { HotelBookingsService } from './hotel-bookings.service';
import type { HotelReservationRow } from './hotel-bookings.service';

const ROW = `{ id, bookingReference, status, guest: { id, name }, guestCount, rooms: [{ roomId, roomNumber, roomType, adults, childAges }], checkInDate, checkOutDate, nightCount, createdAt, confirmedAt, cancelledAt }`;

// HTL-22: served here because the reservations belong to this module; the hotel ownership check
// comes from HotelsService.
@ApiTags('hotels')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@Controller('hotels')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.HOTEL_MODERATOR)
export class HotelReservationsController {
  constructor(private readonly hotelBookingsService: HotelBookingsService) {}

  @Get(':id/reservations')
  @ApiOperation({
    summary: "View your hotel's reservations: guest, dates, status (HTL-22)",
    description:
      'Only reservations that were booked: CONFIRMED, COMPLETED and CANCELLED (a Pending Payment or Expired hold is never shown). Optionally one `status`, and `from` / `to` to keep stays with a night in that range (check-in on or before `to`, check-out after `from`), `checkInDate` to keep only the arrivals of that day, and `reference` to find one booking reference (6 letters or digits, any case). Soonest check-in first, paginated (GEN-05). The guest is shown by name only.',
  })
  @ApiParam({ name: 'id', description: 'Hotel id' })
  @ApiOkResponse({
    description: `Returns { items: [${ROW}], page, limit, total }.`,
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: a status other than CONFIRMED, COMPLETED or CANCELLED, an invalid date (`from`, `to` or `checkInDate`), `to` before `from`, a `reference` that is not 6 letters or digits, a page or limit out of range, or an unknown field.',
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not a hotel moderator, or the hotel is not the one assigned to them (ACC-11).',
  })
  @ApiNotFoundResponse({
    description: "NOT_FOUND: the moderator's assigned hotel is inactive.",
  })
  list(
    @Param('id') id: string,
    @CurrentUser() moderator: AuthenticatedUser,
    @Query() query: ListHotelReservationsQueryDto,
  ): Promise<Paginated<HotelReservationRow>> {
    return this.hotelBookingsService.listForHotel(id, moderator.id, query);
  }
}
