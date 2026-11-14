import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { Payment, PaymentSchema } from './schemas/payment.schema';
import { Refund, RefundSchema } from './schemas/refund.schema';
import { StripeEvent, StripeEventSchema } from './schemas/stripe-event.schema';
import { stripeClientProvider } from './stripe.provider';

@Module({
  imports: [
    // PAY-01: guards for the payment routes, and the PAYMENT_FAILED notification. Neither imports
    // a booking module, so there is no cycle (the booking modules import this one).
    AuthModule,
    NotificationsModule,
    MongooseModule.forFeature([
      { name: Payment.name, schema: PaymentSchema },
      { name: Refund.name, schema: RefundSchema },
      { name: StripeEvent.name, schema: StripeEventSchema },
    ]),
  ],
  controllers: [PaymentsController],
  providers: [PaymentsService, stripeClientProvider],
  // The booking modules register their PaymentBookingHandler on PaymentsService and call
  // onBookingExpired; payments never imports them (payment-booking-handler.ts).
  exports: [PaymentsService],
})
export class PaymentsModule {}
