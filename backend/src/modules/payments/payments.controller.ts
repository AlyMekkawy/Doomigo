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
  ApiBadGatewayResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { Role } from '../../common/enums/shared.enums';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { EmailVerifiedGuard } from '../auth/guards/email-verified.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { PaymentsService } from './payments.service';
import type { PaymentStartView } from './payments.service';

const START_VIEW =
  '{ id, bookingType, bookingId, attemptNumber, amountMinor, currency, status: "PENDING", holdExpiresAt, clientSecret, publishableKey }';

// PAY-01: paying for a Pending Payment flight booking or hotel reservation with Stripe (test
// mode). Payers are travelers; moderators and admins are rejected by RolesGuard.
@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  // ACC-02: paying is part of booking, so it requires a verified email.
  @UseGuards(JwtAuthGuard, RolesGuard, EmailVerifiedGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'Start paying for a Pending Payment booking (PAY-01)',
    description:
      "Creates a Stripe PaymentIntent (test mode) for the booking's own total (never sent by the client) and returns its client secret for Stripe Elements; card details never reach this API. Only for your own booking, while it is PENDING_PAYMENT and inside its hold. The booking is confirmed only when Stripe's webhook reports the payment succeeded.",
  })
  @ApiCreatedResponse({ description: `Returns ${START_VIEW}.` })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: bookingType not FLIGHT or HOTEL, a malformed bookingId, or an unknown field (an amount is never accepted).',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description:
      'EMAIL_NOT_VERIFIED: the email is not verified yet (ACC-02). FORBIDDEN: only travelers pay.',
  })
  @ApiNotFoundResponse({
    description: "NOT_FOUND: an unknown or someone else's booking (ACC-11).",
  })
  @ApiConflictResponse({
    description:
      'HOLD_EXPIRED: the hold has ended. INVALID_STATE_TRANSITION: the booking is not Pending Payment. PAYMENT_IN_PROGRESS: another attempt is pending or processing (details.paymentId); retry it instead.',
  })
  @ApiBadGatewayResponse({
    description:
      'PAYMENT_PROVIDER_ERROR: Stripe could not be reached; the attempt is FAILED and nothing was charged.',
  })
  @ApiServiceUnavailableResponse({
    description: 'PAYMENTS_UNAVAILABLE: Stripe is not configured.',
  })
  start(
    @Body() dto: CreatePaymentDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<PaymentStartView> {
    return this.paymentsService.startPayment(
      dto.bookingType,
      dto.bookingId,
      current.id,
    );
  }
}
