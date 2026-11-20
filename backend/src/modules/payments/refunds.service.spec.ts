import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';

import { PaymentStatus } from '../../common/enums/shared.enums';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import { BookingType, RefundReason, RefundStatus } from './payments.enums';
import { RefundsService } from './refunds.service';
import { Payment } from './schemas/payment.schema';
import { Refund } from './schemas/refund.schema';
import { STRIPE_CLIENT } from './stripe.provider';

// A Mongoose query stand-in: every builder method chains, exec resolves the result.
interface QueryStub {
  session: jest.Mock<QueryStub>;
  select: jest.Mock<QueryStub>;
  sort: jest.Mock<QueryStub>;
  limit: jest.Mock<QueryStub>;
  lean: jest.Mock<QueryStub>;
  exec: jest.Mock<Promise<unknown>>;
}
const query = (result: unknown): QueryStub => {
  const q: QueryStub = {
    session: jest.fn(() => q),
    select: jest.fn(() => q),
    sort: jest.fn(() => q),
    limit: jest.fn(() => q),
    lean: jest.fn(() => q),
    exec: jest.fn().mockResolvedValue(result),
  };
  return q;
};

describe('RefundsService (PAY-03)', () => {
  const bookingId = new Types.ObjectId();
  const userId = new Types.ObjectId();
  const paymentId = new Types.ObjectId();
  const refundId = new Types.ObjectId();

  const payment = {
    _id: paymentId,
    userId,
    bookingType: BookingType.HOTEL,
    bookingId,
    amountMinor: 20000,
    currency: 'USD',
    stripePaymentIntentId: 'pi_paid',
  };
  const pendingRefund = (fields: Record<string, unknown> = {}) => ({
    _id: refundId,
    paymentId,
    userId,
    bookingType: BookingType.HOTEL,
    bookingId,
    amountMinor: 15000,
    currency: 'USD',
    status: RefundStatus.PENDING,
    stripeRefundId: null,
    reason: RefundReason.USER_CANCELLATION,
    failureReason: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...fields,
  });

  const refundModel = {
    create: jest.fn(),
    findOne: jest.fn(),
    findById: jest.fn(),
    find: jest.fn(),
    updateOne: jest.fn(),
    aggregate: jest.fn(),
  };
  const paymentModel = { find: jest.fn(), findById: jest.fn() };
  const notifications = { notify: jest.fn() };
  const stripe = { refunds: { create: jest.fn(), retrieve: jest.fn() } };

  const build = async (client: unknown = stripe) => {
    const module = await Test.createTestingModule({
      providers: [
        RefundsService,
        { provide: getModelToken(Refund.name), useValue: refundModel },
        { provide: getModelToken(Payment.name), useValue: paymentModel },
        { provide: NotificationsService, useValue: notifications },
        { provide: STRIPE_CLIENT, useValue: client },
      ],
    }).compile();
    return module.get(RefundsService);
  };

  beforeEach(() => {
    jest.resetAllMocks();
    refundModel.create.mockResolvedValue([{ _id: refundId }]);
    refundModel.findOne.mockReturnValue(query(null));
    refundModel.updateOne.mockReturnValue(query({ modifiedCount: 1 }));
    paymentModel.find.mockReturnValue(query([payment]));
    refundModel.find.mockReturnValue(query([]));
    refundModel.aggregate.mockReturnValue(query([]));
    paymentModel.findById.mockReturnValue(
      query({ stripePaymentIntentId: 'pi_paid' }),
    );
  });

  describe('getForUser (GET /api/refunds/:id, ACC-11)', () => {
    it("returns the caller's refund with its booking and payment, from stored state only", async () => {
      const service = await build();
      refundModel.findOne.mockReturnValue(query(pendingRefund()));

      await expect(
        service.getForUser(refundId.toString(), userId.toString()),
      ).resolves.toEqual({
        id: refundId.toString(),
        amountMinor: 15000,
        currency: 'USD',
        status: RefundStatus.PENDING,
        reason: RefundReason.USER_CANCELLATION,
        failureReason: null,
        createdAt: expect.any(Date),
        updatedAt: expect.any(Date),
        bookingType: BookingType.HOTEL,
        bookingId: bookingId.toString(),
        paymentId: paymentId.toString(),
      });
      // Owner-scoped query: another user's refund simply does not match.
      expect(refundModel.findOne).toHaveBeenCalledWith({
        _id: refundId.toString(),
        userId,
      });
      expect(stripe.refunds.retrieve).not.toHaveBeenCalled();
    });

    it("is a 404 for someone else's, an unknown or a malformed refund", async () => {
      const service = await build();
      refundModel.findOne.mockReturnValue(query(null));

      for (const id of [refundId.toString(), 'nope']) {
        await expect(
          service.getForUser(id, userId.toString()),
        ).rejects.toMatchObject({ status: 404 });
      }
      expect(refundModel.findOne).toHaveBeenCalledTimes(1);
    });
  });

  describe('recordRefund', () => {
    const request = {
      bookingType: BookingType.HOTEL,
      bookingId,
      amountMinor: 15000,
      reason: RefundReason.USER_CANCELLATION,
      appliedPolicy: {
        policyVersion: 1,
        hoursBefore: 100,
        matchedTierMinHours: 72,
        refundPercent: 75,
        flatFeeMinor: 0,
      },
    };

    it("records a pending refund of the booking's successful payment, in the caller's session, without calling Stripe", async () => {
      const service = await build();
      const session = { id: 'session' } as never;

      await expect(service.recordRefund(request, session)).resolves.toEqual(
        refundId,
      );

      expect(paymentModel.find).toHaveBeenCalledWith({
        status: PaymentStatus.SUCCEEDED,
        $or: [{ bookingType: BookingType.HOTEL, bookingId }],
      });
      const [docs, options] = refundModel.create.mock.calls[0] as [
        Record<string, unknown>[],
        { session: unknown },
      ];
      expect(docs[0]).toMatchObject({
        paymentId,
        userId,
        bookingType: BookingType.HOTEL,
        bookingId,
        amountMinor: 15000,
        currency: 'USD',
        status: RefundStatus.PENDING,
        stripeRefundId: null,
        reason: RefundReason.USER_CANCELLATION,
        changeId: null,
      });
      expect(options.session).toBe(session);
      expect(stripe.refunds.create).not.toHaveBeenCalled();
    });

    it('records nothing for a refund of 0 (SCHEMA.md §7.5)', async () => {
      const service = await build();

      await expect(
        service.recordRefund({ ...request, amountMinor: 0 }),
      ).resolves.toBeNull();
      expect(refundModel.create).not.toHaveBeenCalled();
    });

    it('never refunds more than was paid', async () => {
      const service = await build();

      await expect(
        service.recordRefund({ ...request, amountMinor: 20001 }),
      ).rejects.toThrow(/can be refunded 20000 at most/);
      expect(refundModel.create).not.toHaveBeenCalled();
    });

    it('rejects a fractional or negative amount', async () => {
      const service = await build();

      await expect(
        service.recordRefund({ ...request, amountMinor: 12.5 }),
      ).rejects.toThrow();
      await expect(
        service.recordRefund({ ...request, amountMinor: -1 }),
      ).rejects.toThrow();
    });

    it('refuses a booking without a successful payment', async () => {
      paymentModel.find.mockReturnValue(query([]));
      const service = await build();

      await expect(service.recordRefund(request)).rejects.toThrow(
        /no successful payment/,
      );
    });

    it("returns the refund already recorded for this booking and reason, looked up in the caller's session, without inserting a second one", async () => {
      const existing = new Types.ObjectId();
      const lookup = query([{ _id: existing }]);
      refundModel.find.mockReturnValue(lookup);
      const service = await build();
      const session = { id: 'session' } as never;

      await expect(service.recordRefund(request, session)).resolves.toEqual(
        existing,
      );
      expect(refundModel.find).toHaveBeenCalledWith({
        paymentId: { $in: [paymentId] },
        changeId: null,
        reason: RefundReason.USER_CANCELLATION,
      });
      expect(lookup.session).toHaveBeenCalledWith(session);
      expect(refundModel.create).not.toHaveBeenCalled();
    });

    it('outside a transaction, a parallel insert that wins the race is the refund (duplicate key re-read)', async () => {
      const existing = new Types.ObjectId();
      refundModel.findOne
        .mockReturnValueOnce(query(null))
        .mockReturnValueOnce(query({ _id: existing }));
      refundModel.create.mockRejectedValue({ code: 11000 });
      const service = await build();

      await expect(service.recordRefund(request)).resolves.toEqual(existing);
    });

    it('inside a transaction, a duplicate key is rethrown: MongoDB has aborted the transaction', async () => {
      refundModel.create.mockRejectedValue({ code: 11000 });
      const service = await build();

      await expect(
        service.recordRefund(request, { id: 'session' } as never),
      ).rejects.toEqual({ code: 11000 });
      expect(refundModel.findOne).toHaveBeenCalledTimes(1);
    });
  });

  // FLT-27: a changed flight booking was paid by several payments (its own, and each change's fare
  // difference), and a payment can fund several refunds (a lower fare, then a cancellation).
  describe('recordRefunds (FLT-27)', () => {
    const changeId = new Types.ObjectId();
    const changePaymentId = new Types.ObjectId();
    // Newest first, as the query sorts them.
    const changePayment = {
      ...payment,
      _id: changePaymentId,
      bookingType: BookingType.FLIGHT_CHANGE,
      bookingId: changeId,
      amountMinor: 5000,
      stripePaymentIntentId: 'pi_change',
    };
    const flightPayment = { ...payment, bookingType: BookingType.FLIGHT };
    const request = {
      bookingType: BookingType.FLIGHT,
      bookingId,
      amountMinor: 0,
      reason: RefundReason.PROVIDER_CANCELLATION,
      appliedPolicy: null,
      extraPayers: [
        { bookingType: BookingType.FLIGHT_CHANGE, bookingId: changeId },
      ],
    };
    const created = () =>
      refundModel.create.mock.calls.map(
        ([docs]) => (docs as Record<string, unknown>[])[0],
      );

    beforeEach(() => {
      paymentModel.find.mockReturnValue(query([changePayment, flightPayment]));
      refundModel.create.mockImplementation(() =>
        Promise.resolve([{ _id: new Types.ObjectId() }]),
      );
    });

    it("looks for the booking's own and its changes' successful payments", async () => {
      const service = await build();

      await service.recordRefunds({ ...request, amountMinor: 100 });

      expect(paymentModel.find).toHaveBeenCalledWith({
        status: PaymentStatus.SUCCEEDED,
        $or: [
          { bookingType: BookingType.FLIGHT, bookingId },
          { bookingType: BookingType.FLIGHT_CHANGE, bookingId: changeId },
        ],
      });
    });

    it('takes the newest payment first and the rest from the older one, every part shown on the booking', async () => {
      const service = await build();

      const ids = await service.recordRefunds({
        ...request,
        amountMinor: 25000,
      });

      expect(ids).toHaveLength(2);
      expect(created()).toEqual([
        expect.objectContaining({
          paymentId: changePaymentId,
          amountMinor: 5000,
          bookingType: BookingType.FLIGHT,
          bookingId,
        }),
        expect.objectContaining({
          paymentId,
          amountMinor: 20000,
          bookingType: BookingType.FLIGHT,
          bookingId,
        }),
      ]);
    });

    it('takes only what each payment has left after its earlier refunds (a failed one gave nothing back)', async () => {
      refundModel.aggregate.mockReturnValue(
        query([
          { _id: changePaymentId, total: 5000 },
          { _id: paymentId, total: 3000 },
        ]),
      );
      const service = await build();

      await service.recordRefunds({ ...request, amountMinor: 17000 });

      expect(created()).toEqual([
        expect.objectContaining({ paymentId, amountMinor: 17000 }),
      ]);
      const [pipeline] = refundModel.aggregate.mock.calls[0] as [
        { $match?: Record<string, unknown> }[],
      ];
      expect(pipeline[0].$match).toEqual({
        paymentId: { $in: [changePaymentId, paymentId] },
        status: { $ne: RefundStatus.FAILED },
      });
    });

    it('refuses more than the payments have left, recording nothing', async () => {
      refundModel.aggregate.mockReturnValue(
        query([{ _id: paymentId, total: 3000 }]),
      );
      const service = await build();

      await expect(
        service.recordRefunds({ ...request, amountMinor: 22001 }),
      ).rejects.toThrow(/can be refunded 22000 at most, not 22001/);
      expect(refundModel.create).not.toHaveBeenCalled();
    });

    it("a lower fare's refund carries its change, so the same payment can still be refunded on cancellation", async () => {
      const lowerFare = new Types.ObjectId();
      const service = await build();

      await service.recordRefunds({
        ...request,
        amountMinor: 1000,
        reason: RefundReason.FLIGHT_CHANGE,
        changeId: lowerFare,
      });

      expect(refundModel.find).toHaveBeenCalledWith({
        paymentId: { $in: [changePaymentId, paymentId] },
        changeId: lowerFare,
        reason: RefundReason.FLIGHT_CHANGE,
      });
      expect(refundModel.findOne).toHaveBeenCalledWith({
        paymentId: changePaymentId,
        changeId: lowerFare,
      });
      expect(created()).toEqual([
        expect.objectContaining({
          paymentId: changePaymentId,
          amountMinor: 1000,
          changeId: lowerFare,
          reason: RefundReason.FLIGHT_CHANGE,
        }),
      ]);
    });

    it('returns [] for 0 without reading anything', async () => {
      const service = await build();

      await expect(service.recordRefunds(request)).resolves.toEqual([]);
      expect(paymentModel.find).not.toHaveBeenCalled();
    });
  });

  describe('onModuleInit (FLT-27)', () => {
    it('drops the former unique paymentId index, and ignores it already being gone', async () => {
      const service = await build();
      const dropIndex = jest
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce({ code: 27 });
      Object.assign(refundModel, { collection: { dropIndex } });

      await service.onModuleInit();
      await service.onModuleInit();

      expect(dropIndex).toHaveBeenCalledWith('paymentId_1');
      expect(dropIndex).toHaveBeenCalledTimes(2);
      delete (refundModel as { collection?: unknown }).collection;
    });
  });

  describe('submitRefund', () => {
    it('sends the refund to Stripe with its own id as the idempotency key, stores the Stripe id and notifies', async () => {
      refundModel.findById.mockReturnValue(query(pendingRefund()));
      stripe.refunds.create.mockResolvedValue({
        id: 're_1',
        status: 'pending',
      });
      const service = await build();

      await service.submitRefund(refundId);

      expect(stripe.refunds.create).toHaveBeenCalledWith(
        {
          payment_intent: 'pi_paid',
          amount: 15000,
          metadata: {
            refundId: refundId.toString(),
            bookingType: BookingType.HOTEL,
            bookingId: bookingId.toString(),
          },
        },
        { idempotencyKey: `refund-${refundId.toString()}` },
      );
      expect(refundModel.updateOne).toHaveBeenCalledWith(
        { _id: refundId, stripeRefundId: null },
        { $set: { stripeRefundId: 're_1' } },
      );
      // Still pending at Stripe: the status is not touched yet.
      expect(refundModel.updateOne).toHaveBeenCalledTimes(1);
      expect(notifications.notify).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          type: NotificationType.REFUND_ISSUED,
          title: 'Refund issued',
          payload: {
            bookingType: BookingType.HOTEL,
            bookingId: bookingId.toString(),
          },
        }),
      );
    });

    it('records REFUNDED at once when Stripe settles it immediately', async () => {
      refundModel.findById.mockReturnValue(query(pendingRefund()));
      stripe.refunds.create.mockResolvedValue({
        id: 're_1',
        status: 'succeeded',
      });
      const service = await build();

      await service.submitRefund(refundId);

      expect(refundModel.updateOne).toHaveBeenLastCalledWith(
        {
          _id: refundId,
          status: { $in: [RefundStatus.PENDING] },
        },
        { $set: { status: RefundStatus.REFUNDED, failureReason: null } },
      );
    });

    it('marks the refund FAILED and tells the user when Stripe rejects it', async () => {
      refundModel.findById.mockReturnValue(query(pendingRefund()));
      stripe.refunds.create.mockRejectedValue(
        Object.assign(new Error('Charge has already been refunded.'), {
          type: 'StripeInvalidRequestError',
        }),
      );
      const service = await build();

      await service.submitRefund(refundId);

      expect(refundModel.updateOne).toHaveBeenCalledWith(
        expect.objectContaining({ _id: refundId }),
        {
          $set: {
            status: RefundStatus.FAILED,
            failureReason: 'Charge has already been refunded.',
          },
        },
      );
      expect(notifications.notify).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({ title: 'Refund failed' }),
      );
    });

    it('leaves the refund PENDING for the sweep when Stripe cannot be reached', async () => {
      refundModel.findById.mockReturnValue(query(pendingRefund()));
      stripe.refunds.create.mockRejectedValue(
        Object.assign(new Error('ECONNRESET'), {
          type: 'StripeConnectionError',
        }),
      );
      const service = await build();

      await expect(service.submitRefund(refundId)).resolves.toBeUndefined();

      expect(refundModel.updateOne).not.toHaveBeenCalled();
      expect(notifications.notify).not.toHaveBeenCalled();
    });

    it('never sends a refund twice: one already sent is left alone', async () => {
      refundModel.findById.mockReturnValue(
        query(pendingRefund({ stripeRefundId: 're_1' })),
      );
      const service = await build();

      await service.submitRefund(refundId);

      expect(stripe.refunds.create).not.toHaveBeenCalled();
    });

    it('does not notify twice when a parallel submit already stored the Stripe id', async () => {
      refundModel.findById.mockReturnValue(query(pendingRefund()));
      stripe.refunds.create.mockResolvedValue({
        id: 're_1',
        status: 'pending',
      });
      refundModel.updateOne.mockReturnValue(query({ modifiedCount: 0 }));
      const service = await build();

      await service.submitRefund(refundId);

      expect(notifications.notify).not.toHaveBeenCalled();
    });

    it('keeps the refund pending when Stripe is not configured', async () => {
      refundModel.findById.mockReturnValue(query(pendingRefund()));
      const service = await build(null);

      await service.submitRefund(refundId);

      expect(refundModel.updateOne).not.toHaveBeenCalled();
    });

    it('a notification failure never undoes the refund', async () => {
      refundModel.findById.mockReturnValue(query(pendingRefund()));
      stripe.refunds.create.mockResolvedValue({
        id: 're_1',
        status: 'pending',
      });
      notifications.notify.mockRejectedValue(new Error('db down'));
      const service = await build();

      await expect(service.submitRefund(refundId)).resolves.toBeUndefined();
    });
  });

  describe('refundLatePayment (PAY-01 late success)', () => {
    it('refunds the whole payment, without a policy, and sends it at once', async () => {
      refundModel.findById.mockReturnValue(
        query(
          pendingRefund({
            amountMinor: 20000,
            reason: RefundReason.LATE_PAYMENT_NO_INVENTORY,
          }),
        ),
      );
      stripe.refunds.create.mockResolvedValue({
        id: 're_1',
        status: 'pending',
      });
      const service = await build();

      await service.refundLatePayment(payment);

      const [docs] = refundModel.create.mock.calls[0] as [
        Record<string, unknown>[],
      ];
      expect(docs[0]).toMatchObject({
        amountMinor: 20000,
        reason: RefundReason.LATE_PAYMENT_NO_INVENTORY,
        appliedPolicy: null,
      });
      expect(stripe.refunds.create).toHaveBeenCalledWith(
        expect.objectContaining({ payment_intent: 'pi_paid', amount: 20000 }),
        { idempotencyKey: `refund-${refundId.toString()}` },
      );
      expect(notifications.notify).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          message: expect.stringContaining('refunded in full') as unknown,
        }),
      );
    });
  });

  describe('submitUnsubmitted (sweep)', () => {
    it('sends only refunds that are pending and never reached Stripe', async () => {
      refundModel.find.mockReturnValue(query([{ _id: refundId }]));
      refundModel.findById.mockReturnValue(query(pendingRefund()));
      stripe.refunds.create.mockResolvedValue({
        id: 're_1',
        status: 'pending',
      });
      const service = await build();

      await expect(service.submitUnsubmitted()).resolves.toBe(1);

      expect(refundModel.find).toHaveBeenCalledWith({
        status: RefundStatus.PENDING,
        stripeRefundId: null,
      });
      expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('syncRefund (refund webhooks and the sweep)', () => {
    const sent = (fields: Record<string, unknown> = {}) =>
      pendingRefund({ stripeRefundId: 're_1', ...fields });

    beforeEach(() => {
      refundModel.findOne.mockReturnValue(query(sent()));
    });

    it('re-reads the refund from Stripe and marks it Refunded once Stripe has paid it, without a second notification', async () => {
      stripe.refunds.retrieve.mockResolvedValue({
        id: 're_1',
        status: 'succeeded',
      });
      const service = await build();

      await service.syncRefund('re_1');

      expect(refundModel.findOne).toHaveBeenCalledWith({
        stripeRefundId: 're_1',
      });
      expect(stripe.refunds.retrieve).toHaveBeenCalledWith('re_1');
      expect(refundModel.updateOne).toHaveBeenCalledWith(
        { _id: refundId, status: { $in: [RefundStatus.PENDING] } },
        {
          $set: { status: RefundStatus.REFUNDED, failureReason: null },
        },
      );
      expect(notifications.notify).not.toHaveBeenCalled();
    });

    it.each([
      ['a pending refund', sent()],
      ['a refund Stripe paid earlier', sent({ status: RefundStatus.REFUNDED })],
    ])(
      "marks %s Failed with Stripe's reason and tells the user",
      async (_, stored) => {
        refundModel.findOne.mockReturnValue(query(stored));
        stripe.refunds.retrieve.mockResolvedValue({
          id: 're_1',
          status: 'failed',
          failure_reason: 'expired_or_canceled_card',
        });
        const service = await build();

        await service.syncRefund('re_1');

        expect(refundModel.updateOne).toHaveBeenCalledWith(
          {
            _id: refundId,
            status: {
              $in: [RefundStatus.PENDING, RefundStatus.REFUNDED],
            },
          },
          {
            $set: {
              status: RefundStatus.FAILED,
              failureReason: 'expired_or_canceled_card',
            },
          },
        );
        expect(notifications.notify).toHaveBeenCalledTimes(1);
        expect(notifications.notify).toHaveBeenCalledWith(
          userId,
          expect.objectContaining({ title: 'Refund failed' }),
        );
      },
    );

    it('a failure another delivery already applied is not notified again', async () => {
      refundModel.updateOne.mockReturnValue(query({ modifiedCount: 0 }));
      stripe.refunds.retrieve.mockResolvedValue({
        id: 're_1',
        status: 'failed',
      });
      const service = await build();

      await service.syncRefund('re_1');

      expect(notifications.notify).not.toHaveBeenCalled();
    });

    it('changes nothing while Stripe still has it pending, or when it is already in that status', async () => {
      stripe.refunds.retrieve.mockResolvedValueOnce({
        id: 're_1',
        status: 'pending',
      });
      stripe.refunds.retrieve.mockResolvedValueOnce({
        id: 're_1',
        status: 'requires_action',
      });
      const service = await build();

      await service.syncRefund('re_1');
      await service.syncRefund('re_1');
      refundModel.findOne.mockReturnValue(
        query(sent({ status: RefundStatus.REFUNDED })),
      );
      stripe.refunds.retrieve.mockResolvedValue({
        id: 're_1',
        status: 'succeeded',
      });
      await service.syncRefund('re_1');

      expect(refundModel.updateOne).not.toHaveBeenCalled();
    });

    it('ignores a refund that is not ours, without asking Stripe', async () => {
      refundModel.findOne.mockReturnValue(query(null));
      const service = await build();

      await service.syncRefund('re_someone_else');

      expect(stripe.refunds.retrieve).not.toHaveBeenCalled();
      expect(refundModel.updateOne).not.toHaveBeenCalled();
    });
  });

  describe('full refunds of a payment no booking takes', () => {
    beforeEach(() => {
      refundModel.findById.mockReturnValue(
        query(
          pendingRefund({
            reason: RefundReason.DUPLICATE_PAYMENT,
            amountMinor: 20000,
          }),
        ),
      );
      stripe.refunds.create.mockResolvedValue({
        id: 're_1',
        status: 'pending',
      });
    });

    it('refunds a duplicate payment in full and says the booking was already paid', async () => {
      const service = await build();

      await service.refundDuplicatePayment(payment);

      const [docs] = refundModel.create.mock.calls[0] as [
        Record<string, unknown>[],
      ];
      expect(docs[0]).toMatchObject({
        amountMinor: 20000,
        reason: RefundReason.DUPLICATE_PAYMENT,
        appliedPolicy: null,
      });
      expect(notifications.notify).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          title: 'Refund issued',
          message: expect.stringMatching(/already paid.*second payment/),
        }),
      );
      expect(notifications.notify).not.toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          message: expect.stringMatching(/after its hold ended/),
        }),
      );
    });
  });

  describe('reconcilePending (sweep)', () => {
    it('re-checks sent refunds still Pending after a minute, least recently checked first, stamps each check, and goes on past a failure', async () => {
      const now = new Date('2026-11-16T12:00:00.000Z');
      const a = new Types.ObjectId();
      const b = new Types.ObjectId();
      const due = query([
        { _id: a, stripeRefundId: 're_a' },
        { _id: b, stripeRefundId: 're_b' },
      ]);
      refundModel.find.mockReturnValue(due);
      refundModel.findOne.mockReturnValue(query(pendingRefund()));
      stripe.refunds.retrieve
        .mockRejectedValueOnce(new Error('Stripe is unreachable'))
        .mockResolvedValueOnce({ id: 're_b', status: 'succeeded' });
      const service = await build();

      await expect(service.reconcilePending(now)).resolves.toBe(2);

      expect(refundModel.find).toHaveBeenCalledWith({
        status: RefundStatus.PENDING,
        stripeRefundId: { $type: 'string' },
        updatedAt: { $lt: new Date('2026-11-16T11:59:00.000Z') },
      });
      expect(due.sort).toHaveBeenCalledWith({ checkedAt: 1, updatedAt: 1 });
      expect(stripe.refunds.retrieve.mock.calls).toEqual([['re_a'], ['re_b']]);
      // re_b's status change, and a checkedAt stamp for both (the failed check too) that
      // leaves updatedAt alone.
      expect(refundModel.updateOne).toHaveBeenCalledTimes(3);
      for (const _id of [a, b]) {
        expect(refundModel.updateOne).toHaveBeenCalledWith(
          { _id },
          { $set: { checkedAt: now } },
          { timestamps: false },
        );
      }
    });
  });

  describe('getForBooking', () => {
    it("shows the booking's refund for its details", async () => {
      refundModel.findOne.mockReturnValue(query(pendingRefund()));
      const service = await build();

      await expect(
        service.getForBooking(BookingType.HOTEL, bookingId),
      ).resolves.toMatchObject({
        id: refundId.toString(),
        amountMinor: 15000,
        currency: 'USD',
        status: RefundStatus.PENDING,
        reason: RefundReason.USER_CANCELLATION,
        failureReason: null,
      });
    });

    it('returns null for a booking without a refund, or a malformed id', async () => {
      refundModel.findOne.mockReturnValue(query(null));
      const service = await build();

      await expect(
        service.getForBooking(BookingType.HOTEL, bookingId),
      ).resolves.toBeNull();
      await expect(
        service.getForBooking(BookingType.HOTEL, 'nope'),
      ).resolves.toBeNull();
    });
  });
});
