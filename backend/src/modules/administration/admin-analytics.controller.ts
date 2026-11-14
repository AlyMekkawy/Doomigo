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
  })
  @ApiOkResponse({
    description:
      'Returns { period: { from, to }, summary: { totalBookings, confirmedBookings, cancelledBookings, pendingBookings, totalRevenue: { totalMinor, currency } }, items: [{ providerId, providerName, providerType, totalBookings, confirmedBookings, cancelledBookings, pendingBookings, revenue: { totalMinor, currency } }], page, limit, total } sorted by revenue descending.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid page, limit (1-100), type (AIRLINE/HOTEL), status, providerId, from/to (YYYY-MM-DD), or to before from.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  getAnalytics(
    @Query() query: AdminAnalyticsQueryDto,
  ): Promise<AdminAnalyticsResponse> {
    return this.administrationService.getAnalytics(query);
  }
}
