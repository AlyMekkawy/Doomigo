import { HttpException, HttpStatus } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';

import { PaymentStatus } from '../../common/enums/shared.enums';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import type { BookingPaymentHandler } from './booking-payment-handler';
import {
  BookingType,
  PaymentEventSource,
  RefundReason,
  RefundStatus,
  StripeEventStatus,
} from './payments.enums';
import {
  PaymentsService,
  canPaymentTransition,
  toPaymentStatus,
} from './payments.service';
import { Payment } from './schemas/payment.schema';
import { Refund } from './schemas/refund.schema';
import { StripeEvent } from './schemas/stripe-event.schema';
import { StripeGateway } from './stripe.gateway';

// The refund transaction runs its callback directly; the e2e suite covers real transactions.
jest.mock('../../common/database/with-transaction', () => ({
  withTransaction: (_connection: unknown, fn: (session: unknown) => unknown) =>
    fn({ id: 'session' }),
}));

// A chainable mongoose query resolving to value.
const query = (value: unknown) => {
  const chain = {
    sort: () => chain,
    select: () => chain,
    lean: () => chain,
    session: () => chain,
    exec: () => Promise.resolve(value),
  };
  return chain;
};

const duplicateKey = () => Object.assign(new Error('E11000'), { code: 11000 });

const httpError = async (promise: Promise<unknown>) => {
  const error = (await promise.catch((caught: unknown) => caught)) as HttpException;
  expect(error).toBeInstanceOf(HttpException);
  return {
    status: error.getStatus(),
    body: error.getResponse() as { code: string },
  };
};

describe('PaymentsService (PAY-01)', () => {
  const userId = new Types.ObjectId();
  const bookingId = new Types.ObjectId();

  const paymentModel = {
    find: jest.fn(),
    findOne: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    updateOne: jest.fn(),
  };
  const refundModel = { exists: jest.fn(), create: jest.fn() };
  const stripeEventModel = {
    create: jest.fn(),
    findOneAndUpdate: jest.fn(),
    updateOne: jest.fn(),
  };
  const gateway = {
    isConfigured: true,
    createPaymentIntent: jest.fn(),
    retrievePaymentIntent: jest.fn(),
    cancelPaymentIntent: jest.fn(),
    createRefund: jest.fn(),
    constructEvent: jest.fn(),
  };
  const notifications = { notify: jest.fn() };
  const handler = {
    getPayable: jest.fn(),
    recordPaymentStatus: jest.fn(),
    confirmPaid: jest.fn(),
  };
  const audit = jest.fn();

  let service: PaymentsService;

  const storedPayment = (fields: Partial<Payment> = {}) => ({
    _id: new Types.ObjectId(),
    userId,
    bookingType: BookingType.HOTEL,
    bookingId,
    attemptNumber: 1,
    amountMinor: 30000,
    currency: 'USD',
    status: PaymentStatus.PENDING,
    stripePaymentIntentId: 'pi_1',
    idempotencyKey: 'payment-key',
    failureReason: null,
    verifiedAt: null,
    statusHistory: [],
    ...fields,
  });

  const intent = (fields: Record<string, unknown> = {}) => ({
    id: 'pi_1',
    status: 'succeeded',
    amountMinor: 30000,
    currency: 'USD',
    clientSecret: 'pi_1_secret_x',
    lastErrorMessage: null,
    ...fields,
  });

  beforeEach(async () => {
    jest.resetAllMocks();
    gateway.isConfigured = true;
    paymentModel.updateOne.mockReturnValue(query({ modifiedCount: 1 }));
    stripeEventModel.updateOne.mockReturnValue(query({ modifiedCount: 1 }));
    notifications.notify.mockResolvedValue(undefined);
    handler.getPayable.mockResolvedValue({
      amountMinor: 30000,
      currency: 'USD',
      holdExpiresAt: new Date('2099-01-01T00:10:00Z'),
    });

    const module = await Test.createTestingModule({
      providers: [
        PaymentsService,
        { provide: getModelToken(Payment.name), useValue: paymentModel },
        { provide: getModelToken(Refund.name), useValue: refundModel },
        { provide: getModelToken(StripeEvent.name), useValue: stripeEventModel },
        { provide: getConnectionToken(), useValue: {} },
        { provide: StripeGateway, useValue: gateway },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();
    service = module.get(PaymentsService);
    service.registerHandler(
      BookingType.HOTEL,
      handler as unknown as BookingPaymentHandler,
    );
    service.onAudit(audit);
  });

  describe('payment state machine (SCHEMA.md §7.3)', () => {
    it.each([
      [PaymentStatus.PENDING, PaymentStatus.SUCCEEDED, true],
      [PaymentStatus.PENDING, PaymentStatus.EXPIRED, true],
      [PaymentStatus.PROCESSING, PaymentStatus.SUCCEEDED, true],
      [PaymentStatus.FAILED, PaymentStatus.SUCCEEDED, true],
      [PaymentStatus.SUCCEEDED, PaymentStatus.FAILED, false],
      [PaymentStatus.SUCCEEDED, PaymentStatus.CANCELED, false],
      [PaymentStatus.CANCELED, PaymentStatus.SUCCEEDED, false],
      [PaymentStatus.EXPIRED, PaymentStatus.SUCCEEDED, false],
      [PaymentStatus.PROCESSING, PaymentStatus.PENDING, false],
    ])('%s -> %s allowed: %s', (from, to, allowed) => {
      expect(canPaymentTransition(from, to)).toBe(allowed);
    });

    it.each([
      ['succeeded', null, PaymentStatus.SUCCEEDED],
      ['processing', null, PaymentStatus.PROCESSING],
      ['canceled', null, PaymentStatus.CANCELED],
      ['requires_payment_method', null, PaymentStatus.PENDING],
      ['requires_payment_method', 'Your card was declined.', PaymentStatus.FAILED],
      ['requires_action', null, PaymentStatus.PENDING],
    ] as const)('Stripe %s (error %s) is %s', (status, error, expected) => {
      expect(toPaymentStatus({ status, lastErrorMessage: error })).toBe(
        expected,
      );
    });
  });

  it('accepts one handler per booking type', () => {
    expect(() =>
      service.registerHandler(
        BookingType.HOTEL,
        handler as unknown as BookingPaymentHandler,
      ),
    ).toThrow('already registered');
  });

  describe('startPayment', () => {
    it('flight bookings are not implemented yet (FLT-23): 501', async () => {
      const { status, body } = await httpError(
        service.startPayment(BookingType.FLIGHT, bookingId.toString(), 'u1'),
      );

      expect(status).toBe(HttpStatus.NOT_IMPLEMENTED);
      expect(body.code).toBe('NOT_IMPLEMENTED');
    });

    it('without Stripe keys: 503 PAYMENTS_UNAVAILABLE and nothing created', async () => {
      gateway.isConfigured = false;

      const { status, body } = await httpError(
        service.startPayment(BookingType.HOTEL, bookingId.toString(), 'u1'),
      );

      expect(status).toBe(HttpStatus.SERVICE_UNAVAILABLE);
      expect(body.code).toBe('PAYMENTS_UNAVAILABLE');
      expect(paymentModel.create).not.toHaveBeenCalled();
    });

    it('a malformed booking id is a 404', async () => {
      const { status } = await httpError(
        service.startPayment(BookingType.HOTEL, 'nope', userId.toString()),
      );

      expect(status).toBe(HttpStatus.NOT_FOUND);
      expect(handler.getPayable).not.toHaveBeenCalled();
    });

    it("passes on the booking module's refusal (e.g. POLICIES_NOT_ACCEPTED)", async () => {
      handler.getPayable.mockRejectedValue(
        new HttpException({ code: 'POLICIES_NOT_ACCEPTED' }, 409),
      );

      const { body } = await httpError(
        service.startPayment(
          BookingType.HOTEL,
          bookingId.toString(),
          userId.toString(),
        ),
      );

      expect(body.code).toBe('POLICIES_NOT_ACCEPTED');
      expect(paymentModel.create).not.toHaveBeenCalled();
    });

    it.each([PaymentStatus.PENDING, PaymentStatus.PROCESSING])(
      'refuses while an attempt is %s: 409 PAYMENT_IN_PROGRESS',
      async (status) => {
        paymentModel.find.mockReturnValue(query([storedPayment({ status })]));

        const { body } = await httpError(
          service.startPayment(
            BookingType.HOTEL,
            bookingId.toString(),
            userId.toString(),
          ),
        );

        expect(body.code).toBe('PAYMENT_IN_PROGRESS');
        expect(gateway.createPaymentIntent).not.toHaveBeenCalled();
      },
    );

    it('charges the amount read from the booking and returns the client secret, never storing it', async () => {
      paymentModel.find.mockReturnValue(query([]));
      const created = storedPayment({ stripePaymentIntentId: null });
      paymentModel.create.mockResolvedValue({ toObject: () => created });
      gateway.createPaymentIntent.mockResolvedValue(
        intent({ status: 'requires_payment_method' }),
      );

      const view = await service.startPayment(
        BookingType.HOTEL,
        bookingId.toString(),
        userId.toString(),
      );

      expect(paymentModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          attemptNumber: 1,
          amountMinor: 30000,
          currency: 'USD',
          status: PaymentStatus.PENDING,
        }),
      );
      expect(gateway.createPaymentIntent).toHaveBeenCalledWith({
        amountMinor: 30000,
        currency: 'USD',
        metadata: {
          paymentId: created._id.toString(),
          bookingType: BookingType.HOTEL,
          bookingId: bookingId.toString(),
        },
        idempotencyKey: created.idempotencyKey,
      });
      expect(paymentModel.updateOne).toHaveBeenCalledWith(
        { _id: created._id },
        { $set: { stripePaymentIntentId: 'pi_1' } },
      );
      expect(JSON.stringify(paymentModel.updateOne.mock.calls)).not.toContain(
        'secret',
      );
      expect(handler.recordPaymentStatus).toHaveBeenCalledWith(
        bookingId.toString(),
        created._id,
        PaymentStatus.PENDING,
      );
      expect(view).toMatchObject({
        paymentId: created._id.toString(),
        attemptNumber: 1,
        clientSecret: 'pi_1_secret_x',
        amountMinor: 30000,
      });
    });

    it('a parallel start that created the same attempt: 409 PAYMENT_IN_PROGRESS', async () => {
      paymentModel.find.mockReturnValue(query([]));
      paymentModel.create.mockRejectedValue(duplicateKey());

      const { body } = await httpError(
        service.startPayment(
          BookingType.HOTEL,
          bookingId.toString(),
          userId.toString(),
        ),
      );

      expect(body.code).toBe('PAYMENT_IN_PROGRESS');
    });

    it('Stripe down: the attempt is FAILED and 503 is returned', async () => {
      paymentModel.find.mockReturnValue(query([]));
      const created = storedPayment({ stripePaymentIntentId: null });
      paymentModel.create.mockResolvedValue({ toObject: () => created });
      gateway.createPaymentIntent.mockRejectedValue(new Error('ECONNRESET'));

      const { body } = await httpError(
        service.startPayment(
          BookingType.HOTEL,
          bookingId.toString(),
          userId.toString(),
        ),
      );

      expect(body.code).toBe('PAYMENTS_UNAVAILABLE');
      expect(paymentModel.updateOne).toHaveBeenCalledWith(
        { _id: created._id, status: PaymentStatus.PENDING },
        expect.objectContaining({
          $set: expect.objectContaining({ status: PaymentStatus.FAILED }),
        }),
      );
    });

    it('cancels an earlier failed PaymentIntent before a new attempt', async () => {
      const failed = storedPayment({ status: PaymentStatus.FAILED });
      paymentModel.find.mockReturnValue(query([failed]));
      gateway.cancelPaymentIntent.mockResolvedValue(
        intent({ status: 'canceled' }),
      );
      const created = storedPayment({ attemptNumber: 2 });
      paymentModel.create.mockResolvedValue({ toObject: () => created });
      gateway.createPaymentIntent.mockResolvedValue(intent({ id: 'pi_2' }));

      const view = await service.startPayment(
        BookingType.HOTEL,
        bookingId.toString(),
        userId.toString(),
      );

      expect(gateway.cancelPaymentIntent).toHaveBeenCalledWith('pi_1');
      expect(paymentModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ attemptNumber: 2 }),
      );
      expect(view.attemptNumber).toBe(2);
    });
  });

  describe('handleWebhook', () => {
    const event = (type = 'payment_intent.succeeded') => ({
      id: 'evt_1',
      type,
      data: { object: { id: 'pi_1', object: 'payment_intent' } },
    });

    it.each([
      [undefined, 'sig'],
      [Buffer.from('{}'), undefined],
    ])('no body or no signature: 400', async (body, signature) => {
      const { status } = await httpError(service.handleWebhook(body, signature));

      expect(status).toBe(HttpStatus.BAD_REQUEST);
      expect(gateway.constructEvent).not.toHaveBeenCalled();
    });

    it('a signature that does not verify: 400, nothing recorded', async () => {
      gateway.constructEvent.mockImplementation(() => {
        throw new Error('No signatures found matching the expected signature');
      });

      const { status, body } = await httpError(
        service.handleWebhook(Buffer.from('{}'), 't=1,v1=bad'),
      );

      expect(status).toBe(HttpStatus.BAD_REQUEST);
      expect(body.code).toBe('VALIDATION_FAILED');
      expect(stripeEventModel.create).not.toHaveBeenCalled();
    });

    it('a repeated delivery of a processed event does nothing', async () => {
      gateway.constructEvent.mockReturnValue(event());
      stripeEventModel.create.mockRejectedValue(duplicateKey());
      stripeEventModel.findOneAndUpdate.mockReturnValue(query(null));

      await expect(
        service.handleWebhook(Buffer.from('{}'), 'sig'),
      ).resolves.toEqual({ received: true, duplicate: true });
      expect(gateway.retrievePaymentIntent).not.toHaveBeenCalled();
      expect(handler.confirmPaid).not.toHaveBeenCalled();
    });

    it('a repeated delivery of a FAILED event is processed again', async () => {
      gateway.constructEvent.mockReturnValue(event());
      stripeEventModel.create.mockRejectedValue(duplicateKey());
      stripeEventModel.findOneAndUpdate.mockReturnValue(query({}));
      gateway.retrievePaymentIntent.mockResolvedValue(intent());
      paymentModel.findOne.mockReturnValue(
        query(storedPayment({ status: PaymentStatus.SUCCEEDED })),
      );
      handler.confirmPaid.mockResolvedValue('CONFIRMED');

      await expect(
        service.handleWebhook(Buffer.from('{}'), 'sig'),
      ).resolves.toEqual({ received: true });
      expect(stripeEventModel.findOneAndUpdate).toHaveBeenCalledWith(
        { eventId: 'evt_1', status: StripeEventStatus.FAILED },
        expect.anything(),
      );
      expect(handler.confirmPaid).toHaveBeenCalled();
    });

    it('success: re-reads the PaymentIntent, marks the payment SUCCEEDED and asks the booking module to confirm', async () => {
      gateway.constructEvent.mockReturnValue(event());
      stripeEventModel.create.mockResolvedValue({});
      gateway.retrievePaymentIntent.mockResolvedValue(intent());
      const payment = storedPayment();
      paymentModel.findOne.mockReturnValue(query(payment));
      handler.confirmPaid.mockResolvedValue('CONFIRMED');

      await service.handleWebhook(Buffer.from('{}'), 'sig');

      expect(gateway.retrievePaymentIntent).toHaveBeenCalledWith('pi_1');
      expect(paymentModel.updateOne).toHaveBeenCalledWith(
        { _id: payment._id, status: PaymentStatus.PENDING },
        expect.objectContaining({
          $set: expect.objectContaining({
            status: PaymentStatus.SUCCEEDED,
            verifiedAt: expect.any(Date),
          }),
          $push: {
            statusHistory: {
              $each: [
                expect.objectContaining({
                  status: PaymentStatus.SUCCEEDED,
                  source: PaymentEventSource.WEBHOOK,
                }),
              ],
              $slice: -20,
            },
          },
        }),
      );
      expect(handler.confirmPaid).toHaveBeenCalledWith(
        bookingId.toString(),
        payment._id,
      );
      expect(refundModel.create).not.toHaveBeenCalled();
      expect(stripeEventModel.updateOne).toHaveBeenCalledWith(
        { eventId: 'evt_1' },
        {
          $set: expect.objectContaining({
            status: StripeEventStatus.PROCESSED,
          }),
        },
      );
    });

    it('never confirms when Stripe took a different amount; the event is FAILED', async () => {
      gateway.constructEvent.mockReturnValue(event());
      stripeEventModel.create.mockResolvedValue({});
      gateway.retrievePaymentIntent.mockResolvedValue(
        intent({ amountMinor: 1 }),
      );
      paymentModel.findOne.mockReturnValue(query(storedPayment()));

      await expect(
        service.handleWebhook(Buffer.from('{}'), 'sig'),
      ).rejects.toThrow('does not match');
      expect(handler.confirmPaid).not.toHaveBeenCalled();
      expect(stripeEventModel.updateOne).toHaveBeenCalledWith(
        { eventId: 'evt_1' },
        {
          $set: expect.objectContaining({ status: StripeEventStatus.FAILED }),
        },
      );
    });

    it('late success (NO_INVENTORY): full Stripe refund, Refund + audit, REFUND_ISSUED', async () => {
      gateway.constructEvent.mockReturnValue(event());
      stripeEventModel.create.mockResolvedValue({});
      gateway.retrievePaymentIntent.mockResolvedValue(intent());
      const payment = storedPayment();
      paymentModel.findOne.mockReturnValue(query(payment));
      handler.confirmPaid.mockResolvedValue('NO_INVENTORY');
      refundModel.exists.mockReturnValue(query(null));
      gateway.createRefund.mockResolvedValue({ id: 're_1', status: 'succeeded' });

      await service.handleWebhook(Buffer.from('{}'), 'sig');

      expect(gateway.createRefund).toHaveBeenCalledWith(
        expect.objectContaining({
          paymentIntentId: 'pi_1',
          amountMinor: 30000,
          idempotencyKey: `late-refund-${payment._id.toString()}`,
        }),
      );
      expect(refundModel.create).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            paymentId: payment._id,
            amountMinor: 30000,
            status: RefundStatus.SUCCEEDED,
            stripeRefundId: 're_1',
            reason: RefundReason.LATE_PAYMENT_NO_INVENTORY,
            appliedPolicy: null,
          }),
        ],
        { session: { id: 'session' } },
      );
      expect(audit).toHaveBeenCalledWith(
        expect.objectContaining({
          actorRole: 'SYSTEM',
          action: 'LATE_PAYMENT_AUTO_REFUND',
          targetType: 'PAYMENT',
          targetId: payment._id,
        }),
        { id: 'session' },
      );
      expect(notifications.notify).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({ type: NotificationType.REFUND_ISSUED }),
      );
    });

    it('late success already refunded: no second refund', async () => {
      gateway.constructEvent.mockReturnValue(event());
      stripeEventModel.create.mockResolvedValue({});
      gateway.retrievePaymentIntent.mockResolvedValue(intent());
      paymentModel.findOne.mockReturnValue(
        query(storedPayment({ status: PaymentStatus.SUCCEEDED })),
      );
      handler.confirmPaid.mockResolvedValue('NO_INVENTORY');
      refundModel.exists.mockReturnValue(query({ _id: 'r1' }));

      await service.handleWebhook(Buffer.from('{}'), 'sig');

      expect(gateway.createRefund).not.toHaveBeenCalled();
    });

    it('failure: the payment is FAILED, the booking stays payable, PAYMENT_FAILED is sent once', async () => {
      gateway.constructEvent.mockReturnValue(
        event('payment_intent.payment_failed'),
      );
      stripeEventModel.create.mockResolvedValue({});
      gateway.retrievePaymentIntent.mockResolvedValue(
        intent({
          status: 'requires_payment_method',
          lastErrorMessage: 'Your card was declined.',
        }),
      );
      const payment = storedPayment();
      paymentModel.findOne.mockReturnValue(query(payment));

      await service.handleWebhook(Buffer.from('{}'), 'sig');

      expect(handler.confirmPaid).not.toHaveBeenCalled();
      expect(handler.recordPaymentStatus).toHaveBeenCalledWith(
        bookingId.toString(),
        payment._id,
        PaymentStatus.FAILED,
      );
      expect(notifications.notify).toHaveBeenCalledTimes(1);
      expect(notifications.notify).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          type: NotificationType.PAYMENT_FAILED,
          message: expect.stringContaining('Your card was declined.'),
        }),
      );
    });

    it('ignores PaymentIntents that are not ours', async () => {
      gateway.constructEvent.mockReturnValue(event());
      stripeEventModel.create.mockResolvedValue({});
      gateway.retrievePaymentIntent.mockResolvedValue(intent());
      paymentModel.findOne.mockReturnValue(query(null));

      await expect(
        service.handleWebhook(Buffer.from('{}'), 'sig'),
      ).resolves.toEqual({ received: true });
      expect(handler.confirmPaid).not.toHaveBeenCalled();
    });
  });

  describe('onBookingExpired', () => {
    it('cancels the open PaymentIntent and marks the payment EXPIRED', async () => {
      const payment = storedPayment();
      paymentModel.find.mockReturnValue(query([payment]));
      gateway.cancelPaymentIntent.mockResolvedValue(
        intent({ status: 'canceled' }),
      );

      await service.onBookingExpired(BookingType.HOTEL, bookingId.toString());

      expect(gateway.cancelPaymentIntent).toHaveBeenCalledWith('pi_1');
      expect(paymentModel.updateOne).toHaveBeenCalledWith(
        { _id: payment._id, status: PaymentStatus.PENDING },
        expect.objectContaining({
          $set: { status: PaymentStatus.EXPIRED },
        }),
      );
    });

    it('a PaymentIntent that already succeeded is handled as a late payment', async () => {
      paymentModel.find.mockReturnValue(query([storedPayment()]));
      gateway.cancelPaymentIntent.mockResolvedValue(intent());
      handler.confirmPaid.mockResolvedValue('NO_INVENTORY');
      refundModel.exists.mockReturnValue(query(null));
      gateway.createRefund.mockResolvedValue({ id: 're_1', status: 'pending' });

      await service.onBookingExpired(BookingType.HOTEL, bookingId.toString());

      expect(handler.confirmPaid).toHaveBeenCalled();
      expect(refundModel.create).toHaveBeenCalledWith(
        [expect.objectContaining({ status: RefundStatus.PENDING })],
        expect.anything(),
      );
    });

    it('never throws: a Stripe error is logged', async () => {
      paymentModel.find.mockReturnValue(query([storedPayment()]));
      gateway.cancelPaymentIntent.mockRejectedValue(new Error('Stripe down'));

      await expect(
        service.onBookingExpired(BookingType.HOTEL, bookingId.toString()),
      ).resolves.toBeUndefined();
    });
  });
});
