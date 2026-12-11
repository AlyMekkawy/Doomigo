import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { Role } from '../../common/enums/shared.enums';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AdminBookingListItem } from './administration.service';
import { AdministrationService } from './administration.service';
import { ListAdminBookingsQueryDto } from './dto/list-admin-bookings-query.dto';

// Admin-only, read-only oversight of flight and hotel bookings. Booking data is
// read through the owning booking modules; nothing here changes a booking.
@ApiTags('admin')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminBookingsController {
  constructor(private readonly administrationService: AdministrationService) {}

  @Get('bookings')
  @ApiOperation({
    summary:
      'Read-only list of all flight and hotel bookings, filterable by type, status and booking date (ACC-17)',
  })
  @ApiOkResponse({
    description:
      "Returns { items: [{ id, type: FLIGHT|HOTEL, reference (null until confirmed), user: { id, name, email } (null if the account no longer exists), providers: [{ id, name }] (airlines or hotel), travelStart, travelEnd (flight: ISO instants of first departure / last arrival; hotel: check-in / check-out dates), amount: { totalMinor, currency }, status, bookedAt; flight items also: travelStartLocal, travelStartTimeZone, travelStartUtcOffset, travelEndLocal, travelEndTimeZone, travelEndUtcOffset (the first departure in its origin airport's local time and the last arrival in its destination airport's, GEN-06) }], page, limit, total }, newest booking first.",
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid page, limit (1-100), type, status, from/to (YYYY-MM-DD), to before from, an unknown parameter, or page × limit over 10000 (details.page; narrow the filters instead).',
  })
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  listBookings(
    @Query() query: ListAdminBookingsQueryDto,
  ): Promise<Paginated<AdminBookingListItem>> {
    return this.administrationService.listBookings(query);
  }
}
