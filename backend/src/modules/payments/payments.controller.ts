import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';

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
  '{ paymentId, bookingType, bookingId, attemptNumber, status, amountMinor, currency, holdExpiresAt, clientSecret }';
const START_CONFLICTS =
  'INVALID_STATE_TRANSITION: the booking is not Pending Payment (or was already paid). HOLD_EXPIRED: its hold has ended. POLICIES_NOT_ACCEPTED: the provider policies were not accepted first (PAY-02). PAYMENT_IN_PROGRESS: another attempt is open or being processed.';
const UNAVAILABLE =
  'PAYMENTS_UNAVAILABLE: Stripe is not configured or could not be reached; nothing was charged.';

// PAY-01: pay for a Pending Payment booking with Stripe (test mode). Card details go from the
// browser to Stripe (Stripe Elements); the booking is confirmed only from the verified webhook.
@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  // ACC-02: paying requires a verified email.
  @UseGuards(JwtAuthGuard, RolesGuard, EmailVerifiedGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'Start paying for a Pending Payment booking (PAY-01)',
    description:
      'Creates a Stripe PaymentIntent for the booking total (read from the booking, never sent) and returns its client secret for Stripe Elements. Only for your own Pending Payment booking, inside its hold, after accepting the policies (PAY-02). The booking is confirmed only when Stripe reports the payment succeeded (webhook). Hotel reservations only for now: flight bookings answer 501 until FLT-23.',
  })
  @ApiCreatedResponse({
    description: `Returns ${START_VIEW}. The clientSecret is not stored; keep it in the page only.`,
  })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED: an unknown bookingType or a malformed bookingId.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description:
      'EMAIL_NOT_VERIFIED: the email is not verified yet (ACC-02). FORBIDDEN: only travelers pay.',
  })
  @ApiNotFoundResponse({
    description: "NOT_FOUND: unknown or someone else's booking (ACC-11).",
  })
  @ApiConflictResponse({ description: START_CONFLICTS })
  @ApiResponse({
    status: HttpStatus.NOT_IMPLEMENTED,
    description: 'NOT_IMPLEMENTED: flight booking payments (FLT-23).',
  })
  @ApiServiceUnavailableResponse({ description: UNAVAILABLE })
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

  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Stripe webhook (PAY-01, HTL-17)',
    description:
      "Called by Stripe only. The Stripe-Signature header is verified against the raw body; each event is processed once (a repeated delivery answers 200 and does nothing). The PaymentIntent is re-read from Stripe, never trusted from the event. A succeeded payment confirms the booking (HTL-17); one that arrives after the booking expired is refunded in full. A failed one sends a PAYMENT_FAILED notification and the booking stays payable until its hold ends.",
  })
  @ApiHeader({ name: 'stripe-signature', required: true })
  @ApiOkResponse({ description: 'Returns { received: true, duplicate? }.' })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED on stripe-signature: missing or invalid signature.',
  })
  @ApiServiceUnavailableResponse({ description: UNAVAILABLE })
  webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature: string | undefined,
  ): Promise<{ received: true; duplicate?: true }> {
    return this.paymentsService.handleWebhook(req.rawBody, signature);
  }

  @Post(':id/retry')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, RolesGuard, EmailVerifiedGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'Retry a payment with a new attempt (PAY-01)',
    description:
      'For the latest attempt of your booking when it failed, was cancelled, or was left unfinished: its PaymentIntent is cancelled at Stripe and a new attempt (next attemptNumber) with a new client secret is created. Same booking checks as starting a payment; allowed until the hold ends.',
  })
  @ApiParam({ name: 'id', description: 'Payment id' })
  @ApiCreatedResponse({ description: `Returns ${START_VIEW}.` })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description:
      'EMAIL_NOT_VERIFIED: the email is not verified yet (ACC-02). FORBIDDEN: only travelers pay.',
  })
  @ApiNotFoundResponse({
    description: "NOT_FOUND: unknown, malformed or someone else's payment or booking.",
  })
  @ApiConflictResponse({
    description: `${START_CONFLICTS} INVALID_STATE_TRANSITION also: not the latest attempt, or an attempt that succeeded or expired.`,
  })
  @ApiServiceUnavailableResponse({ description: UNAVAILABLE })
  retry(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<PaymentStartView> {
    return this.paymentsService.retryPayment(id, current.id);
  }
}
