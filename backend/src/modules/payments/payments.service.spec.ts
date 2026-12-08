import { HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';

import { PaymentStatus } from '../../common/enums/shared.enums';
import type { PaymentBookingHandler } from './payment-booking-handler';
import { BookingType } from './payments.enums';
import { PaymentsService } from './payments.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RefundsService } from './refunds.service';
import { Payment } from './schemas/payment.schema';
import { StripeEvent } from './schemas/stripe-event.schema';
import { STRIPE_CLIENT } from './stripe.provider';

const chain = (result: unknown) => ({
  lean: jest.fn().mockReturnThis(),
  exec: jest.fn().mockResolvedValue(result),
});

const errorOf = async (promise: Promise<unknown>) => {
  const error = (await promise.catch(
    (caught: unknown) => caught,
  )) as HttpException;
  expect(error).toBeInstanceOf(HttpException);
  return {
    status: error.getStatus(),
    body: error.getResponse() as Record<string, unknown>,
  };
};

describe('PaymentsService (PAY-01)', () => {
  const bookingId = new Types.ObjectId().toString();
  const userId = new Types.ObjectId().toString();
  const holdExpiresAt = new Date(Date.now() + 5 * 60_000);

  const paymentModel = {
    findById: jest.fn(),
    findOne: jest.fn(),
    find: jest.fn(),
    countDocuments: jest.fn(),
    create: jest.fn(),
    updateOne: jest.fn(),
  };
  const eventModel = {
    create: jest.fn(),
    updateOne: jest.fn(),
  };
  const notifications = { notify: jest.fn() };
  const refunds = {
    refundLatePayment: jest.fn(),
    refundDuplicatePayment: jest.fn(),
    syncRefund: jest.fn(),
  };
  const stripe = {
    paymentIntents: {
      create: jest.fn(),
      cancel: jest.fn(),
      retrieve: jest.fn(),
    },
    webhooks: { constructEvent: jest.fn() },
  };
  // Plain jest.fn properties (not interface methods), registered through a cast below.
  const handlerMocks = {
    getPayable: jest.fn(),
    claimPayment: jest.fn(),
    syncPaymentStatus: jest.fn(),
    getStatus: jest.fn(),
    confirm: jest.fn(),
  };
  const handler = handlerMocks as unknown as PaymentBookingHandler;

  const build = async (client: unknown = stripe) => {
    const module = await Test.createTestingModule({
      providers: [
        PaymentsService,
        { provide: getModelToken(Payment.name), useValue: paymentModel },
        { provide: getModelToken(StripeEvent.name), useValue: eventModel },
        { provide: NotificationsService, useValue: notifications },
        { provide: RefundsService, useValue: refunds },
        { provide: STRIPE_CLIENT, useValue: client },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              key === 'STRIPE_PUBLISHABLE_KEY'
                ? 'pk_test_x'
                : key === 'STRIPE_WEBHOOK_SECRET'
                  ? 'whsec_test'
                  : undefined,
          },
        },
      ],
    }).compile();
    const service = module.get(PaymentsService);
    service.registerBookingHandler(BookingType.HOTEL, handler);
    return service;
  };

  const stored = (status: PaymentStatus, intent: string | null = 'pi_old') => ({
    _id: new Types.ObjectId(),
    status,
    stripePaymentIntentId: intent,
  });

  beforeEach(() => {
    jest.resetAllMocks();
    handlerMocks.getPayable.mockResolvedValue({
      amountMinor: 20000,
      currency: 'USD',
      holdExpiresAt,
      latestPaymentId: null,
    });
    handlerMocks.claimPayment.mockResolvedValue(true);
    paymentModel.countDocuments.mockReturnValue(chain(0));
    paymentModel.create.mockImplementation((doc: object) =>
      Promise.resolve({ toObject: () => ({ ...doc }) }),
    );
    paymentModel.updateOne.mockReturnValue(chain({ modifiedCount: 1 }));
    stripe.paymentIntents.create.mockResolvedValue({
      id: 'pi_new',
      client_secret: 'pi_new_secret',
    });
  });

  it('refuses a second handler for the same booking type', async () => {
    const service = await build();
    expect(() =>
      service.registerBookingHandler(BookingType.HOTEL, handler),
    ).toThrow();
  });

  describe('startPayment', () => {
    it("charges the booking's own total and returns the client secret without storing it", async () => {
      const service = await build();

      const view = await service.startPayment(
        BookingType.HOTEL,
        bookingId,
        userId,
      );

      expect(view).toMatchObject({
        bookingType: BookingType.HOTEL,
        bookingId,
        attemptNumber: 1,
        amountMinor: 20000,
        currency: 'USD',
        status: PaymentStatus.PENDING,
        holdExpiresAt,
        clientSecret: 'pi_new_secret',
        publishableKey: 'pk_test_x',
      });
      const created = paymentModel.create.mock.calls[0][0] as Record<
        string,
        unknown
      >;
      expect(created).toMatchObject({
        amountMinor: 20000,
        currency: 'USD',
        status: 'PENDING',
      });
      expect(JSON.stringify(created)).not.toContain('secret');
      expect(stripe.paymentIntents.create).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 20000, currency: 'usd' }),
        { idempotencyKey: created.idempotencyKey },
      );
      expect(handlerMocks.claimPayment).toHaveBeenCalledWith(
        bookingId,
        null,
        created._id,
        expect.any(Date),
      );
    });

    it('answers 503 PAYMENTS_UNAVAILABLE when Stripe is not configured', async () => {
      const service = await build(null);

      const { status, body } = await errorOf(
        service.startPayment(BookingType.HOTEL, bookingId, userId),
      );

      expect(status).toBe(503);
      expect(body.code).toBe('PAYMENTS_UNAVAILABLE');
      expect(handlerMocks.getPayable).not.toHaveBeenCalled();
    });

    it.each([PaymentStatus.PENDING, PaymentStatus.PROCESSING])(
      'refuses while the latest attempt is %s (409 PAYMENT_IN_PROGRESS)',
      async (status) => {
        const latest = stored(status);
        handlerMocks.getPayable.mockResolvedValue({
          amountMinor: 1,
          currency: 'USD',
          holdExpiresAt,
          latestPaymentId: latest._id,
        });
        paymentModel.findById.mockReturnValue(chain(latest));
        const service = await build();

        const { status: code, body } = await errorOf(
          service.startPayment(BookingType.HOTEL, bookingId, userId),
        );

        expect(code).toBe(409);
        expect(body).toMatchObject({
          code: 'PAYMENT_IN_PROGRESS',
          details: { paymentId: [latest._id.toString()] },
        });
        expect(handlerMocks.claimPayment).not.toHaveBeenCalled();
      },
    );

    it('loses a parallel start cleanly: 409, its attempt cancelled, Stripe never called', async () => {
      handlerMocks.claimPayment.mockResolvedValue(false);
      const service = await build();

      const { status, body } = await errorOf(
        service.startPayment(BookingType.HOTEL, bookingId, userId),
      );

      expect(status).toBe(409);
      expect(body.code).toBe('PAYMENT_IN_PROGRESS');
      // The Payment is recorded before the claim, so a parallel start always sees it.
      expect(paymentModel.create.mock.invocationCallOrder[0]).toBeLessThan(
        handlerMocks.claimPayment.mock.invocationCallOrder[0],
      );
      expect(paymentModel.updateOne).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          $set: expect.objectContaining({ status: PaymentStatus.CANCELED }),
        }),
      );
      expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
    });

    it('marks the attempt FAILED and answers 502 when Stripe cannot be reached', async () => {
      stripe.paymentIntents.create.mockRejectedValue(new Error('network'));
      const service = await build();

      const { status, body } = await errorOf(
        service.startPayment(BookingType.HOTEL, bookingId, userId),
      );

      expect(status).toBe(502);
      expect(body.code).toBe('PAYMENT_PROVIDER_ERROR');
      expect(paymentModel.updateOne).toHaveBeenCalledWith(
        expect.objectContaining({
          status: { $in: expect.arrayContaining([PaymentStatus.PENDING]) },
        }),
        expect.objectContaining({
          $set: expect.objectContaining({ status: PaymentStatus.FAILED }),
        }),
      );
      expect(handlerMocks.syncPaymentStatus).toHaveBeenCalledWith(
        bookingId,
        expect.any(Types.ObjectId),
        PaymentStatus.FAILED,
      );
    });

    it('cancels a FAILED earlier PaymentIntent before starting a new one', async () => {
      const latest = stored(PaymentStatus.FAILED);
      handlerMocks.getPayable.mockResolvedValue({
        amountMinor: 20000,
        currency: 'USD',
        holdExpiresAt,
        latestPaymentId: latest._id,
      });
      paymentModel.findById.mockReturnValue(chain(latest));
      paymentModel.countDocuments.mockReturnValue(chain(1));
      stripe.paymentIntents.cancel.mockResolvedValue({ status: 'canceled' });
      const service = await build();

      const view = await service.startPayment(
        BookingType.HOTEL,
        bookingId,
        userId,
      );

      expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith('pi_old');
      expect(
        stripe.paymentIntents.cancel.mock.invocationCallOrder[0],
      ).toBeLessThan(stripe.paymentIntents.create.mock.invocationCallOrder[0]);
      expect(view.attemptNumber).toBe(2);
      expect(handlerMocks.claimPayment).toHaveBeenCalledWith(
        bookingId,
        latest._id,
        expect.any(Types.ObjectId),
        expect.any(Date),
      );
    });

    it('never charges twice: an earlier PaymentIntent that already succeeded stops the new attempt', async () => {
      const latest = stored(PaymentStatus.FAILED);
      handlerMocks.getPayable.mockResolvedValue({
        amountMinor: 20000,
        currency: 'USD',
        holdExpiresAt,
        latestPaymentId: latest._id,
      });
      paymentModel.findById.mockReturnValue(chain(latest));
      stripe.paymentIntents.cancel.mockRejectedValue(
        new Error('cannot cancel'),
      );
      stripe.paymentIntents.retrieve.mockResolvedValue({ status: 'succeeded' });
      const service = await build();

      const { status, body } = await errorOf(
        service.startPayment(BookingType.HOTEL, bookingId, userId),
      );

      expect(status).toBe(409);
      expect(body.code).toBe('PAYMENT_IN_PROGRESS');
      expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
    });

    it('never replaces a SUCCEEDED payment whose booking is not confirmed yet', async () => {
      const latest = stored(PaymentStatus.SUCCEEDED);
      handlerMocks.getPayable.mockResolvedValue({
        amountMinor: 20000,
        currency: 'USD',
        holdExpiresAt,
        latestPaymentId: latest._id,
      });
      paymentModel.findById.mockReturnValue(chain(latest));
      const service = await build();

      const { status, body } = await errorOf(
        service.startPayment(BookingType.HOTEL, bookingId, userId),
      );

      expect(status).toBe(409);
      expect(body).toMatchObject({
        code: 'PAYMENT_IN_PROGRESS',
        details: { paymentId: [latest._id.toString()] },
      });
      expect(paymentModel.create).not.toHaveBeenCalled();
      expect(handlerMocks.claimPayment).not.toHaveBeenCalled();
    });
  });

  describe('retryPayment', () => {
    const own = (status: PaymentStatus) => ({
      ...stored(status, 'pi_old'),
      bookingType: BookingType.HOTEL,
      bookingId: new Types.ObjectId(bookingId),
      attemptNumber: 1,
    });
    const asLatest = (payment: { _id: Types.ObjectId }) =>
      handlerMocks.getPayable.mockResolvedValue({
        amountMinor: 20000,
        currency: 'USD',
        holdExpiresAt,
        latestPaymentId: payment._id,
      });

    it("404s a payment that is not the caller's", async () => {
      paymentModel.findOne.mockReturnValue(chain(null));
      const service = await build();

      const { status } = await errorOf(
        service.retryPayment(new Types.ObjectId().toString(), userId),
      );

      expect(status).toBe(404);
      expect(paymentModel.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ userId: new Types.ObjectId(userId) }),
      );
    });

    it('refuses an attempt that is not the latest', async () => {
      const payment = own(PaymentStatus.FAILED);
      paymentModel.findOne.mockReturnValue(chain(payment));
      asLatest({ _id: new Types.ObjectId() });
      const service = await build();

      const { status, body } = await errorOf(
        service.retryPayment(payment._id.toString(), userId),
      );

      expect(status).toBe(409);
      expect(body.code).toBe('INVALID_STATE_TRANSITION');
      expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
    });

    it.each([
      [PaymentStatus.SUCCEEDED, 'INVALID_STATE_TRANSITION'],
      [PaymentStatus.EXPIRED, 'INVALID_STATE_TRANSITION'],
      [PaymentStatus.PROCESSING, 'PAYMENT_IN_PROGRESS'],
    ])('refuses a %s payment (%s)', async (status, code) => {
      const payment = own(status);
      paymentModel.findOne.mockReturnValue(chain(payment));
      asLatest(payment);
      const service = await build();

      const error = await errorOf(
        service.retryPayment(payment._id.toString(), userId),
      );

      expect(error.status).toBe(409);
      expect(error.body.code).toBe(code);
      expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
    });

    it('cancels the old PaymentIntent, then starts the next attempt from it', async () => {
      const payment = own(PaymentStatus.FAILED);
      paymentModel.findOne.mockReturnValue(chain(payment));
      paymentModel.countDocuments.mockReturnValue(chain(1));
      asLatest(payment);
      stripe.paymentIntents.cancel.mockResolvedValue({ status: 'canceled' });
      const service = await build();

      const view = await service.retryPayment(payment._id.toString(), userId);

      expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith('pi_old');
      expect(view.attemptNumber).toBe(2);
      expect(handlerMocks.claimPayment).toHaveBeenCalledWith(
        bookingId,
        payment._id,
        expect.any(Types.ObjectId),
        expect.any(Date),
      );
    });

    it('a CANCELED attempt has nothing left to cancel', async () => {
      const payment = own(PaymentStatus.CANCELED);
      paymentModel.findOne.mockReturnValue(chain(payment));
      asLatest(payment);
      const service = await build();

      await service.retryPayment(payment._id.toString(), userId);

      expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
      expect(stripe.paymentIntents.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('handleWebhook', () => {
    const raw = Buffer.from('{}');
    const intentEvent = (type = 'payment_intent.succeeded') => ({
      id: 'evt_1',
      type,
      data: { object: { id: 'pi_1', object: 'payment_intent' } },
    });
    const ourPayment = {
      ...stored(PaymentStatus.PENDING, 'pi_1'),
      userId: new Types.ObjectId(),
      bookingType: BookingType.HOTEL,
      bookingId: new Types.ObjectId(bookingId),
      amountMinor: 20000,
      currency: 'USD',
    };
    const chargedAt = new Date('2026-11-14T10:05:00.000Z');

    beforeEach(() => {
      eventModel.create.mockResolvedValue({});
      eventModel.updateOne.mockReturnValue(chain({ matchedCount: 1 }));
      paymentModel.findOne.mockReturnValue(chain({ ...ourPayment }));
      handlerMocks.confirm.mockResolvedValue('CONFIRMED');
      stripe.webhooks.constructEvent.mockReturnValue(intentEvent());
      stripe.paymentIntents.retrieve.mockResolvedValue({
        id: 'pi_1',
        status: 'succeeded',
        amount: 20000,
        currency: 'usd',
        latest_charge: { created: chargedAt.getTime() / 1000 },
      });
    });

    it('rejects a missing or wrong signature (400) and records nothing', async () => {
      stripe.webhooks.constructEvent.mockImplementation(() => {
        throw new Error('No signatures found matching the expected signature');
      });
      const service = await build();

      const missing = await errorOf(service.handleWebhook(raw, undefined));
      const wrong = await errorOf(service.handleWebhook(raw, 't=1,v1=bad'));

      expect([missing.status, wrong.status]).toEqual([400, 400]);
      expect(wrong.body.code).toBe('INVALID_STRIPE_SIGNATURE');
      expect(eventModel.create).not.toHaveBeenCalled();
    });

    it('re-reads the PaymentIntent and confirms with the time Stripe recorded the success', async () => {
      const service = await build();

      await expect(service.handleWebhook(raw, 'sig')).resolves.toEqual({
        received: true,
      });

      expect(stripe.paymentIntents.retrieve).toHaveBeenCalledWith('pi_1', {
        expand: ['latest_charge'],
      });
      expect(handlerMocks.confirm).toHaveBeenCalledWith(
        bookingId,
        ourPayment._id,
        chargedAt,
      );
      expect(eventModel.updateOne).toHaveBeenLastCalledWith(
        { eventId: 'evt_1' },
        expect.objectContaining({
          $set: expect.objectContaining({ status: 'PROCESSED' }),
        }),
      );
    });

    it('skips a delivery that was already processed', async () => {
      eventModel.create.mockRejectedValue({ code: 11000 });
      eventModel.updateOne.mockReturnValue(chain({ matchedCount: 0 }));
      const service = await build();

      await expect(service.handleWebhook(raw, 'sig')).resolves.toEqual({
        received: true,
        duplicate: true,
      });
      expect(stripe.paymentIntents.retrieve).not.toHaveBeenCalled();
    });

    it('never confirms a success for a different amount; the event is FAILED and Stripe retries', async () => {
      stripe.paymentIntents.retrieve.mockResolvedValue({
        id: 'pi_1',
        status: 'succeeded',
        amount: 100,
        currency: 'usd',
        latest_charge: null,
      });
      const service = await build();

      await expect(service.handleWebhook(raw, 'sig')).rejects.toThrow();

      expect(handlerMocks.confirm).not.toHaveBeenCalled();
      expect(eventModel.updateOne).toHaveBeenLastCalledWith(
        { eventId: 'evt_1' },
        expect.objectContaining({
          $set: expect.objectContaining({ status: 'FAILED' }),
        }),
      );
    });

    it('a success the booking cannot take is refunded in full (PAY-03) and acknowledged', async () => {
      handlerMocks.confirm.mockResolvedValue('NOT_CONFIRMABLE');
      const service = await build();

      await expect(service.handleWebhook(raw, 'sig')).resolves.toEqual({
        received: true,
      });
      expect(refunds.refundLatePayment).toHaveBeenCalledWith(
        expect.objectContaining({ _id: ourPayment._id, amountMinor: 20000 }),
      );
    });

    it('a confirmed or repeated success is never refunded', async () => {
      handlerMocks.confirm.mockResolvedValueOnce('CONFIRMED');
      handlerMocks.confirm.mockResolvedValueOnce('ALREADY_CONFIRMED');
      const service = await build();

      await service.handleWebhook(raw, 'sig');
      await service.handleWebhook(raw, 'sig');

      expect(refunds.refundLatePayment).not.toHaveBeenCalled();
    });

    it('a second success for an already-paid booking is refunded, never confirmed', async () => {
      paymentModel.updateOne.mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockRejectedValue({ code: 11000 }),
      });
      const service = await build();

      await expect(service.handleWebhook(raw, 'sig')).resolves.toEqual({
        received: true,
      });
      expect(refunds.refundDuplicatePayment).toHaveBeenCalledWith(
        expect.objectContaining({ _id: ourPayment._id }),
      );
      expect(handlerMocks.confirm).not.toHaveBeenCalled();
      expect(refunds.refundLatePayment).not.toHaveBeenCalled();
    });

    it('a refund that cannot be recorded fails the event, so Stripe delivers it again', async () => {
      handlerMocks.confirm.mockResolvedValue('NOT_CONFIRMABLE');
      refunds.refundLatePayment.mockRejectedValue(new Error('db down'));
      const service = await build();

      await expect(service.handleWebhook(raw, 'sig')).rejects.toThrow(
        'db down',
      );
      expect(eventModel.updateOne).toHaveBeenLastCalledWith(
        { eventId: 'evt_1' },
        expect.objectContaining({
          $set: expect.objectContaining({ status: 'FAILED' }),
        }),
      );
    });

    it('records a decline with its reason and notifies the payer once', async () => {
      stripe.webhooks.constructEvent.mockReturnValue(
        intentEvent('payment_intent.payment_failed'),
      );
      stripe.paymentIntents.retrieve.mockResolvedValue({
        id: 'pi_1',
        status: 'requires_payment_method',
        amount: 20000,
        currency: 'usd',
        last_payment_error: { message: 'Your card was declined.' },
      });
      const service = await build();

      await service.handleWebhook(raw, 'sig');

      expect(paymentModel.updateOne).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          $set: expect.objectContaining({
            status: PaymentStatus.FAILED,
            failureReason: 'Your card was declined.',
          }),
        }),
      );
      expect(notifications.notify).toHaveBeenCalledWith(
        ourPayment.userId,
        expect.objectContaining({ type: 'PAYMENT_FAILED' }),
      );
      expect(handlerMocks.confirm).not.toHaveBeenCalled();
    });

    it.each([
      'refund.created',
      'refund.updated',
      'refund.failed',
      'charge.refund.updated',
    ])('passes a %s event to the refunds (PAY-03)', async (type) => {
      stripe.webhooks.constructEvent.mockReturnValue({
        id: 'evt_1',
        type,
        data: { object: { id: 're_1', object: 'refund' } },
      });
      const service = await build();

      await expect(service.handleWebhook(raw, 'sig')).resolves.toEqual({
        received: true,
      });
      expect(refunds.syncRefund).toHaveBeenCalledWith('re_1');
      expect(stripe.paymentIntents.retrieve).not.toHaveBeenCalled();
    });

    it('ignores other events, and refund events whose object is not a refund', async () => {
      stripe.webhooks.constructEvent
        .mockReturnValueOnce({
          id: 'evt_1',
          type: 'charge.refunded',
          data: { object: { id: 'ch_1', object: 'charge' } },
        })
        .mockReturnValueOnce({
          id: 'evt_2',
          type: 'refund.updated',
          data: { object: { id: 'ch_1', object: 'charge' } },
        });
      const service = await build();

      await service.handleWebhook(raw, 'sig');
      await service.handleWebhook(raw, 'sig');

      expect(refunds.syncRefund).not.toHaveBeenCalled();
    });

    it('a refund event that fails is FAILED, so Stripe delivers it again', async () => {
      stripe.webhooks.constructEvent.mockReturnValue({
        id: 'evt_1',
        type: 'refund.updated',
        data: { object: { id: 're_1', object: 'refund' } },
      });
      refunds.syncRefund.mockRejectedValue(new Error('Stripe is unreachable'));
      const service = await build();

      await expect(service.handleWebhook(raw, 'sig')).rejects.toThrow();
      expect(eventModel.updateOne).toHaveBeenLastCalledWith(
        { eventId: 'evt_1' },
        expect.objectContaining({
          $set: expect.objectContaining({ status: 'FAILED' }),
        }),
      );
    });

    it('ignores PaymentIntents that are not ours', async () => {
      paymentModel.findOne.mockReturnValue(chain(null));
      const service = await build();

      await expect(service.handleWebhook(raw, 'sig')).resolves.toEqual({
        received: true,
      });
      expect(handlerMocks.confirm).not.toHaveBeenCalled();
    });
  });

  describe('onBookingExpired', () => {
    it('cancels each open PaymentIntent and expires the payment', async () => {
      const pending = stored(PaymentStatus.PENDING, 'pi_1');
      paymentModel.find.mockReturnValue(chain([pending]));
      stripe.paymentIntents.cancel.mockResolvedValue({ status: 'canceled' });
      const service = await build();

      await service.onBookingExpired(BookingType.HOTEL, bookingId);

      expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith('pi_1');
      expect(paymentModel.updateOne).toHaveBeenCalledWith(
        expect.objectContaining({ _id: pending._id }),
        expect.objectContaining({
          $set: expect.objectContaining({ status: PaymentStatus.EXPIRED }),
        }),
      );
    });

    it('keeps the status Stripe reports when the PaymentIntent already succeeded', async () => {
      const pending = stored(PaymentStatus.PENDING, 'pi_1');
      paymentModel.find.mockReturnValue(chain([pending]));
      stripe.paymentIntents.cancel.mockRejectedValue(
        new Error('cannot cancel'),
      );
      stripe.paymentIntents.retrieve.mockResolvedValue({ status: 'succeeded' });
      const service = await build();

      await service.onBookingExpired(BookingType.HOTEL, bookingId);

      expect(paymentModel.updateOne).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          $set: expect.objectContaining({ status: PaymentStatus.SUCCEEDED }),
        }),
      );
      expect(paymentModel.updateOne).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          $set: expect.objectContaining({ status: PaymentStatus.EXPIRED }),
        }),
      );
    });

    it('never throws, even when Stripe is down', async () => {
      paymentModel.find.mockReturnValue(
        chain([stored(PaymentStatus.PENDING, 'pi_1')]),
      );
      stripe.paymentIntents.cancel.mockRejectedValue(new Error('down'));
      stripe.paymentIntents.retrieve.mockRejectedValue(new Error('down'));
      const service = await build();

      await expect(
        service.onBookingExpired(BookingType.HOTEL, bookingId),
      ).resolves.toBeUndefined();
    });
  });
});
