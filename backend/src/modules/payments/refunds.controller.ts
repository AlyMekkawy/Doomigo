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
import { RefundsService } from './refunds.service';
import type { RefundDetailView } from './refunds.service';

// PAY-03: "show its status (Pending, Refunded, Failed)". The same refunds also appear on the
// booking details (GET /api/flight-bookings/:id, GET /api/hotel-bookings/:id).
@ApiTags('payments')
@Controller('refunds')
export class RefundsController {
  constructor(private readonly refundsService: RefundsService) {}

  @Get(':id')
  // ACC-11: like GET /api/payments/:id, travelers only (admins and moderators get 403); the
  // refund must be the caller's own.
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'One of your refunds and its status (PAY-03)',
    description:
      'Stored state only; never calls Stripe (its webhook and the refund sweep keep the status current).',
  })
  @ApiParam({ name: 'id', description: 'Refund id' })
  @ApiOkResponse({
    description:
      'Returns { id, amountMinor, currency, status: PENDING | REFUNDED | FAILED, reason: USER_CANCELLATION | PROVIDER_CANCELLATION | ADMIN | LATE_PAYMENT_NO_INVENTORY | DUPLICATE_PAYMENT | FLIGHT_CHANGE, failureReason, createdAt, updatedAt, bookingType, bookingId, paymentId }.',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: only travelers have refunds.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: an unknown, malformed or someone else's refund (ACC-11).",
  })
  findOne(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<RefundDetailView> {
    return this.refundsService.getForUser(id, current.id);
  }
}
