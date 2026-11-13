import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { Payment, PaymentSchema } from './schemas/payment.schema';
import { Refund, RefundSchema } from './schemas/refund.schema';
import { StripeEvent, StripeEventSchema } from './schemas/stripe-event.schema';
import { StripeGateway } from './stripe.gateway';

@Module({
  imports: [
    // PAY-01: guards for the payment routes; PAYMENT_FAILED and REFUND_ISSUED notifications.
    // Neither imports a booking module, so there is no cycle.
    AuthModule,
    NotificationsModule,
    MongooseModule.forFeature([
      { name: Payment.name, schema: PaymentSchema },
      { name: Refund.name, schema: RefundSchema },
      { name: StripeEvent.name, schema: StripeEventSchema },
    ]),
  ],
  controllers: [PaymentsController],
  providers: [PaymentsService, StripeGateway],
  // The booking modules register their BookingPaymentHandler on PaymentsService and call
  // onBookingExpired; they are never imported here (booking-payment-handler.ts).
  exports: [PaymentsService],
})
export class PaymentsModule {}
