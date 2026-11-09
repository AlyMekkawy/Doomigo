import { HttpException, HttpStatus } from '@nestjs/common';
import { Types } from 'mongoose';

import { BookingType } from '../payments/payments.enums';
import { NotificationType } from './notifications.enums';
import { NotificationsService } from './notifications.service';

// A Mongoose query stand-in: chainable methods that resolve to `value` on exec().
const query = (value: unknown) => {
  const calls: Record<string, unknown> = {};
  const chain = {
    sort: (v: unknown) => ((calls.sort = v), chain),
    skip: (v: unknown) => ((calls.skip = v), chain),
    limit: (v: unknown) => ((calls.limit = v), chain),
    lean: () => chain,
    exec: () => Promise.resolve(value),
  };
  return { chain, calls };
};

const INPUT = {
  type: NotificationType.BOOKING_CONFIRMED,
  title: 'Booking confirmed',
  message: 'Your booking DG-123 is confirmed.',
  payload: { bookingType: BookingType.FLIGHT, bookingId: 'b1' },
};

describe('NotificationsService (GEN-01)', () => {
  const userId = new Types.ObjectId();
  let model: Record<string, jest.Mock>;
  let service: NotificationsService;

  beforeEach(() => {
    model = {
      create: jest.fn().mockResolvedValue({}),
      insertMany: jest.fn().mockResolvedValue([]),
      find: jest.fn(),
      findOne: jest.fn(),
      findOneAndUpdate: jest.fn(),
      countDocuments: jest.fn(),
      updateMany: jest.fn(),
    };
    service = new NotificationsService(model as never);
  });

  describe('notify', () => {
    it('creates one notification for the user', async () => {
      await service.notify(userId.toString(), INPUT);

      expect(model.create).toHaveBeenCalledWith({ userId, ...INPUT });
    });
  });

  describe('notifyMany', () => {
    it('creates one notification per distinct user in a single insert', async () => {
      const other = new Types.ObjectId();

      await service.notifyMany([userId, other, userId.toString()], INPUT);

      expect(model.insertMany).toHaveBeenCalledTimes(1);
      expect(model.insertMany).toHaveBeenCalledWith([
        { userId, ...INPUT },
        { userId: other, ...INPUT },
      ]);
    });

    it('does nothing for an empty list', async () => {
      await service.notifyMany([], INPUT);

      expect(model.insertMany).not.toHaveBeenCalled();
    });
  });

  describe('listForUser', () => {
    it('returns the user’s notifications newest first, paginated, with the view fields', async () => {
      const id = new Types.ObjectId();
      const createdAt = new Date('2026-11-06T10:00:00Z');
      const { chain, calls } = query([
        {
          _id: id,
          userId,
          ...INPUT,
          readAt: null,
          createdAt,
          updatedAt: createdAt,
          __v: 0,
        },
      ]);
      model.find.mockReturnValue(chain);
      model.countDocuments.mockReturnValue(query(21).chain);

      const result = await service.listForUser(userId.toString(), {
        page: 3,
        limit: 10,
      });

      expect(model.find).toHaveBeenCalledWith({ userId });
      expect(model.countDocuments).toHaveBeenCalledWith({ userId });
      expect(calls).toEqual({
        sort: { createdAt: -1, _id: -1 },
        skip: 20,
        limit: 10,
      });
      expect(result).toEqual({
        items: [
          {
            id: id.toString(),
            type: INPUT.type,
            title: INPUT.title,
            message: INPUT.message,
            payload: INPUT.payload,
            readAt: null,
            createdAt,
          },
        ],
        page: 3,
        limit: 10,
        total: 21,
      });
    });

    it('filters to unread notifications when asked', async () => {
      model.find.mockReturnValue(query([]).chain);
      model.countDocuments.mockReturnValue(query(0).chain);

      await service.listForUser(userId, {
        page: 1,
        limit: 10,
        unreadOnly: true,
      });

      expect(model.find).toHaveBeenCalledWith({ userId, readAt: null });
      expect(model.countDocuments).toHaveBeenCalledWith({
        userId,
        readAt: null,
      });
    });

    it('returns payload null when none was stored', async () => {
      model.find.mockReturnValue(
        query([
          {
            _id: new Types.ObjectId(),
            ...INPUT,
            payload: undefined,
            readAt: null,
            createdAt: new Date(),
          },
        ]).chain,
      );
      model.countDocuments.mockReturnValue(query(1).chain);

      const result = await service.listForUser(userId, { page: 1, limit: 10 });

      expect(result.items[0].payload).toBeNull();
    });
  });

  describe('unreadCount', () => {
    it('counts the user’s unread notifications', async () => {
      model.countDocuments.mockReturnValue(query(4).chain);

      await expect(service.unreadCount(userId)).resolves.toBe(4);
      expect(model.countDocuments).toHaveBeenCalledWith({
        userId,
        readAt: null,
      });
    });
  });

  describe('markRead', () => {
    const id = new Types.ObjectId();
    const row = (readAt: Date | null) => ({
      _id: id,
      ...INPUT,
      readAt,
      createdAt: new Date(),
    });

    const expectNotFound = async (promise: Promise<unknown>) => {
      const error = await promise.catch((e: unknown) => e);
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.NOT_FOUND);
      expect((error as HttpException).getResponse()).toEqual({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Notification not found',
      });
    };

    it('sets readAt on the user’s own unread notification', async () => {
      const readAt = new Date();
      model.findOneAndUpdate.mockReturnValue(query(row(readAt)).chain);

      const view = await service.markRead(userId, id.toString());

      expect(model.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: id, userId, readAt: null },
        { $set: { readAt: expect.any(Date) } },
        { returnDocument: 'after' },
      );
      expect(view).toMatchObject({ id: id.toString(), readAt });
      expect(model.findOne).not.toHaveBeenCalled();
    });

    it('keeps the first readAt when the notification is already read', async () => {
      const firstRead = new Date('2026-11-01T00:00:00Z');
      model.findOneAndUpdate.mockReturnValue(query(null).chain);
      model.findOne.mockReturnValue(query(row(firstRead)).chain);

      const view = await service.markRead(userId, id.toString());

      expect(model.findOne).toHaveBeenCalledWith({ _id: id, userId });
      expect(view.readAt).toBe(firstRead);
    });

    it('returns 404 for a notification that is not the user’s (or does not exist)', async () => {
      model.findOneAndUpdate.mockReturnValue(query(null).chain);
      model.findOne.mockReturnValue(query(null).chain);

      await expectNotFound(service.markRead(userId, id.toString()));
    });

    it('returns 404 for an invalid id without querying', async () => {
      await expectNotFound(service.markRead(userId, 'not-an-id'));
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });
  });

  describe('markAllRead', () => {
    it('marks every unread notification of the user and reports how many', async () => {
      model.updateMany.mockReturnValue(query({ modifiedCount: 3 }).chain);

      await expect(service.markAllRead(userId)).resolves.toEqual({
        updated: 3,
      });
      expect(model.updateMany).toHaveBeenCalledWith(
        { userId, readAt: null },
        { $set: { readAt: expect.any(Date) } },
      );
    });
  });
});
