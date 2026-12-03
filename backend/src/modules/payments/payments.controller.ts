import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiBadGatewayResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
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
import type { PaymentStartView, PaymentView } from './payments.service';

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
      'HOLD_EXPIRED: the hold has ended. INVALID_STATE_TRANSITION: the booking is not Pending Payment. PAYMENT_IN_PROGRESS: another attempt is pending, processing or already succeeded (details.paymentId); retry a pending one, or wait for the booking to be confirmed.',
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

  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Stripe webhook (Stripe only) (PAY-01, FLT-23, HTL-17)',
    description:
      "Called by Stripe, never by the frontend: no session; Stripe authenticates with the Stripe-Signature header, checked against the raw body. Each event is processed once (a repeated delivery is acknowledged and skipped). The PaymentIntent is re-read from Stripe; a success confirms the booking only if Stripe recorded it within the booking's hold.",
  })
  @ApiHeader({
    name: 'stripe-signature',
    required: true,
    description: "Stripe's signature of the raw body",
  })
  @ApiBody({
    description:
      'A Stripe event, exactly as Stripe sends it (payment_intent.* and refund events are handled). It can only be tried with a payload signed by Stripe, e.g. with `stripe listen --forward-to localhost:3000/api/payments/webhook` and `stripe trigger payment_intent.succeeded`; an unsigned body from this page gets 400 INVALID_STRIPE_SIGNATURE.',
    schema: {
      type: 'object',
      required: ['id', 'type', 'data'],
      properties: {
        id: { type: 'string', example: 'evt_1Q2w3E4r5T6y7U8i' },
        type: { type: 'string', example: 'payment_intent.succeeded' },
        data: {
          type: 'object',
          properties: {
            object: {
              type: 'object',
              description: 'The PaymentIntent or Refund the event is about',
            },
          },
        },
      },
    },
  })
  @ApiOkResponse({
    description:
      'Returns { received: true } (with duplicate: true for a repeated delivery).',
  })
  @ApiBadRequestResponse({
    description: 'INVALID_STRIPE_SIGNATURE: the signature is missing or wrong.',
  })
  @ApiServiceUnavailableResponse({
    description:
      'PAYMENTS_UNAVAILABLE: Stripe or its webhook secret is not configured.',
  })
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
    summary: 'Retry a failed or abandoned payment (PAY-01)',
    description:
      "Creates a new attempt (next attemptNumber) with a new PaymentIntent for the same booking, until its hold ends. Only your own payment, and only the booking's latest attempt: FAILED or CANCELED, or PENDING (an abandoned checkout). The old PaymentIntent is cancelled first so it can never succeed later.",
  })
  @ApiParam({ name: 'id', description: 'Payment id' })
  @ApiCreatedResponse({ description: `Returns ${START_VIEW}.` })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description: 'EMAIL_NOT_VERIFIED (ACC-02). FORBIDDEN: only travelers pay.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: an unknown, malformed or someone else's payment (ACC-11).",
  })
  @ApiConflictResponse({
    description:
      'HOLD_EXPIRED: the hold has ended. INVALID_STATE_TRANSITION: not the latest attempt, a SUCCEEDED or EXPIRED payment, or a booking that is not Pending Payment. PAYMENT_IN_PROGRESS: Stripe is processing the payment (or it already succeeded), or a parallel retry won.',
  })
  @ApiBadGatewayResponse({
    description:
      'PAYMENT_PROVIDER_ERROR: Stripe could not be reached; the new attempt is FAILED.',
  })
  @ApiServiceUnavailableResponse({
    description: 'PAYMENTS_UNAVAILABLE: Stripe is not configured.',
  })
  retry(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<PaymentStartView> {
    return this.paymentsService.retryPayment(id, current.id);
  }

  @Get(':id')
  // ACC-11: like every other booking route, travelers only (admins and moderators get 403).
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: "One of your payments, with its booking's status (PAY-01)",
    description:
      "Poll this after Stripe Elements confirms the card: the payment's status (and failureReason after a decline) and booking: { status, bookingReference } once the webhook has confirmed the booking. Stored state only; never calls Stripe.",
  })
  @ApiParam({ name: 'id', description: 'Payment id' })
  @ApiOkResponse({
    description:
      'Returns { id, bookingType, bookingId, attemptNumber, amountMinor, currency, status, failureReason, verifiedAt, createdAt, updatedAt, booking: { status, bookingReference } }.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: only travelers have payments.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: an unknown, malformed or someone else's payment (ACC-11).",
  })
  findOne(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<PaymentView> {
    return this.paymentsService.getForUser(id, current.id);
  }
}
