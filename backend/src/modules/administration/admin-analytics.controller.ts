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

import { Role } from '../../common/enums/shared.enums';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AdminAnalyticsResponse } from './administration.service';
import { AdministrationService } from './administration.service';
import { AdminAnalyticsQueryDto } from './dto/admin-analytics-query.dto';

// Admin-only analytics dashboard showing bookings and revenue per provider (BON-01).
@ApiTags('admin')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminAnalyticsController {
  constructor(private readonly administrationService: AdministrationService) {}

  @Get('analytics')
  @ApiOperation({
    summary:
      'Admin analytics dashboard showing bookings and revenue per provider over a selected period (BON-01)',
    description:
      'Period: a booking falls in from..to (inclusive UTC days) by the day it was paid (confirmedAt), or, if it never was, the day it was made (createdAt). Revenue is the money paid and kept, in the platform booking currency (PAY-04: BOOKING_CURRENCY, EGP by default): the full total for Confirmed and Completed bookings, total − refund for Cancelled ones (FLT-06, FLT-26, HTL-21), 0 for Pending Payment and Expired. A status filter only narrows which bookings are counted. paidBookings counts Confirmed and Completed, cancelledBookings Cancelled, pendingBookings Pending Payment (Expired bookings count only in totalBookings). A round trip on two airlines appears under both, each with the price of its own flights; the summary counts every booking once (so per-airline rows may differ from it by a minor unit of rounding). Every active provider is listed, with zeros when it had no bookings; a deactivated one appears when it had bookings in the period.',
  })
  @ApiOkResponse({
    description:
      'Returns { period: { from, to }, summary: { totalBookings, paidBookings, cancelledBookings, pendingBookings, totalRevenue: { totalMinor, currency } }, items: [{ providerId, providerName, providerType, totalBookings, paidBookings, cancelledBookings, pendingBookings, revenue: { totalMinor, currency } }], page, limit, total }. period.from / period.to are null when not given. Items are sorted by revenue descending, then totalBookings descending, then providerName.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid page, limit (1-100), type (AIRLINE/HOTEL), status, providerId, from/to (YYYY-MM-DD), to before from, or an unknown parameter.',
  })
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  getAnalytics(
    @Query() query: AdminAnalyticsQueryDto,
  ): Promise<AdminAnalyticsResponse> {
    return this.administrationService.getAnalytics(query);
  }
}
