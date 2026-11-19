import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { BookingStatus } from '../../common/enums/shared.enums';
import { HotelsService } from '../hotels/hotels.service';
import { NotificationsService } from '../notifications/notifications.service';
import { UsersService } from '../users/users.service';
import { HotelBookingsService } from './hotel-bookings.service';
import { HotelBooking } from './schemas/hotel-booking.schema';
import { Review } from './schemas/review.schema';

// HTL-23: the guest's own review of a Completed reservation. Kept apart from
// hotel-bookings.service.spec.ts; the e2e suite covers the real transactions and indexes.
const exec = (result: unknown) => ({
  lean: jest.fn().mockReturnThis(),
  session: jest.fn().mockReturnThis(),
  exec: jest.fn().mockResolvedValue(result),
});

const errorCode = async (promise: Promise<unknown>) =>
  promise.then(
    () => 'resolved',
    (error: { getResponse?: () => { code?: string } }) =>
      error.getResponse?.().code,
  );

describe('HotelBookingsService reviews (HTL-23)', () => {
  let service: HotelBookingsService;
  const userId = new Types.ObjectId().toString();
  const bookingId = new Types.ObjectId();
  const hotelId = new Types.ObjectId();
  const reviewId = new Types.ObjectId();
  const createdAt = new Date('2026-11-01T10:00:00Z');

  const hotelBookingModel = { findOne: jest.fn() };
  const reviewModel = {
    exists: jest.fn(),
    create: jest.fn(),
    aggregate: jest.fn(),
    findById: jest.fn(),
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
    deleteOne: jest.fn(),
  };
  const hotelsService = { setReviewStats: jest.fn() };
  const session = {
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    abortTransaction: jest.fn(),
    inTransaction: jest.fn(),
    endSession: jest.fn(),
  };
  const connection = { startSession: jest.fn() };

  const stored = (fields: Record<string, unknown> = {}) => ({
    _id: reviewId,
    hotelBookingId: bookingId,
    hotelId,
    authorUserId: new Types.ObjectId(userId),
    rating: 4,
    text: 'Lovely',
    moderation: { isHidden: false },
    createdAt,
    editedAt: null,
    ...fields,
  });

  const arrangeBooking = (status: BookingStatus | null) =>
    hotelBookingModel.findOne.mockReturnValue(
      exec(status ? { _id: bookingId, hotelId, status } : null),
    );
  const arrangeStats = (stats: { count: number; avg: number }[]) =>
    reviewModel.aggregate.mockReturnValue(exec(stats));

  beforeEach(async () => {
    jest.resetAllMocks();
    connection.startSession.mockResolvedValue(session);
    session.inTransaction.mockReturnValue(true);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HotelBookingsService,
        {
          provide: getModelToken(HotelBooking.name),
          useValue: hotelBookingModel,
        },
        { provide: getModelToken(Review.name), useValue: reviewModel },
        { provide: HotelsService, useValue: hotelsService },
        { provide: UsersService, useValue: {} },
        { provide: NotificationsService, useValue: { notify: jest.fn() } },
        { provide: getConnectionToken(), useValue: connection },
      ],
    }).compile();

    service = module.get(HotelBookingsService);
  });

  describe('createReview', () => {
    it('reviews a Completed reservation and recomputes the hotel in the same transaction', async () => {
      arrangeBooking(BookingStatus.COMPLETED);
      reviewModel.exists.mockReturnValue(exec(null));
      reviewModel.create.mockResolvedValue([
        { toObject: () => stored({ text: null }) },
      ]);
      arrangeStats([{ count: 3, avg: 4.333 }]);

      const view = await service.createReview(userId, bookingId.toString(), {
        rating: 4,
      });

      expect(view).toEqual({
        id: reviewId.toString(),
        hotelBookingId: bookingId.toString(),
        hotelId: hotelId.toString(),
        rating: 4,
        text: null,
        isHidden: false,
        createdAt,
        editedAt: null,
        replies: [],
      });
      // ACC-11: the reservation is looked up with its owner.
      expect(hotelBookingModel.findOne.mock.calls[0][0]).toEqual({
        _id: bookingId.toString(),
        userId: new Types.ObjectId(userId),
      });
      // The hotel comes from the reservation.
      expect(reviewModel.create).toHaveBeenCalledWith(
        [
          {
            hotelBookingId: bookingId,
            hotelId,
            authorUserId: new Types.ObjectId(userId),
            rating: 4,
            text: null,
          },
        ],
        { session },
      );
      expect(hotelsService.setReviewStats).toHaveBeenCalledWith(
        hotelId,
        3,
        4.3,
        session,
      );
      expect(session.commitTransaction).toHaveBeenCalled();
    });

    it('returns 404 for a malformed id without opening a transaction', async () => {
      await expect(
        service.createReview(userId, 'nope', { rating: 5 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(connection.startSession).not.toHaveBeenCalled();
    });

    it("returns 404 for an unknown or someone else's reservation (ACC-11)", async () => {
      arrangeBooking(null);

      await expect(
        service.createReview(userId, bookingId.toString(), { rating: 5 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(reviewModel.create).not.toHaveBeenCalled();
    });

    it.each([
      BookingStatus.PENDING_PAYMENT,
      BookingStatus.CONFIRMED,
      BookingStatus.CANCELLED,
      BookingStatus.EXPIRED,
    ])('refuses a %s reservation', async (status) => {
      arrangeBooking(status);

      await expect(
        errorCode(
          service.createReview(userId, bookingId.toString(), { rating: 5 }),
        ),
      ).resolves.toBe('RESERVATION_NOT_COMPLETED');
      expect(reviewModel.create).not.toHaveBeenCalled();
      expect(hotelsService.setReviewStats).not.toHaveBeenCalled();
    });

    it('refuses a second review of the same reservation', async () => {
      arrangeBooking(BookingStatus.COMPLETED);
      reviewModel.exists.mockReturnValue(exec({ _id: reviewId }));

      await expect(
        errorCode(
          service.createReview(userId, bookingId.toString(), { rating: 5 }),
        ),
      ).resolves.toBe('REVIEW_ALREADY_EXISTS');
      expect(reviewModel.create).not.toHaveBeenCalled();
    });

    it('maps a duplicate key from a parallel submission to 409', async () => {
      arrangeBooking(BookingStatus.COMPLETED);
      reviewModel.exists.mockReturnValue(exec(null));
      reviewModel.create.mockRejectedValue(
        Object.assign(new Error('E11000'), { code: 11000 }),
      );

      const result = service.createReview(userId, bookingId.toString(), {
        rating: 5,
      });

      await expect(errorCode(result)).resolves.toBe('REVIEW_ALREADY_EXISTS');
      expect(session.abortTransaction).toHaveBeenCalled();
    });
  });

  describe('updateReview', () => {
    it('edits the rating, sets editedAt and recomputes the hotel', async () => {
      reviewModel.findById.mockReturnValue(exec(stored()));
      const editedAt = new Date();
      reviewModel.findOneAndUpdate.mockReturnValue(
        exec(stored({ rating: 2, editedAt })),
      );
      arrangeStats([{ count: 1, avg: 2 }]);

      const view = await service.updateReview(userId, reviewId.toString(), {
        rating: 2,
      });

      expect(view).toMatchObject({ rating: 2, text: 'Lovely', editedAt });
      const [filter, update] = reviewModel.findOneAndUpdate.mock.calls[0];
      expect(filter).toMatchObject({
        _id: reviewId,
        'moderation.isHidden': { $ne: true },
      });
      expect(update.$set).toEqual({ rating: 2, editedAt: expect.any(Date) });
      expect(hotelsService.setReviewStats).toHaveBeenCalledWith(
        hotelId,
        1,
        2,
        session,
      );
    });

    it('removes the written review with a null text', async () => {
      reviewModel.findById.mockReturnValue(exec(stored()));
      reviewModel.findOneAndUpdate.mockReturnValue(
        exec(stored({ text: null })),
      );
      arrangeStats([{ count: 1, avg: 4 }]);

      await service.updateReview(userId, reviewId.toString(), { text: null });

      expect(reviewModel.findOneAndUpdate.mock.calls[0][1].$set).toEqual({
        text: null,
        editedAt: expect.any(Date),
      });
    });

    it('refuses to edit a review a moderator hid (it can still be deleted)', async () => {
      reviewModel.findById.mockReturnValue(
        exec(stored({ moderation: { isHidden: true } })),
      );

      await expect(
        service.updateReview(userId, reviewId.toString(), { rating: 1 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(reviewModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it("returns 403 for someone else's review and 404 for their hidden one", async () => {
      const other = new Types.ObjectId();
      reviewModel.findById.mockReturnValueOnce(
        exec(stored({ authorUserId: other })),
      );
      reviewModel.findById.mockReturnValueOnce(
        exec(stored({ authorUserId: other, moderation: { isHidden: true } })),
      );

      await expect(
        service.updateReview(userId, reviewId.toString(), { rating: 1 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.updateReview(userId, reviewId.toString(), { rating: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(reviewModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('returns 404 for an unknown or malformed id', async () => {
      reviewModel.findById.mockReturnValue(exec(null));

      await expect(
        service.updateReview(userId, reviewId.toString(), { rating: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.updateReview(userId, 'nope', { rating: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('returns 404 when the review was deleted or hidden between the read and the write', async () => {
      reviewModel.findById.mockReturnValue(exec(stored()));
      reviewModel.findOneAndUpdate.mockReturnValue(exec(null));

      await expect(
        service.updateReview(userId, reviewId.toString(), { rating: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(hotelsService.setReviewStats).not.toHaveBeenCalled();
    });
  });

  describe('deleteReview', () => {
    it('deletes, closes its open reports and recomputes the hotel in one transaction', async () => {
      const handler = jest.fn();
      service.onContentRemoved(handler);
      reviewModel.findById.mockReturnValue(exec(stored()));
      reviewModel.deleteOne.mockReturnValue(exec({ deletedCount: 1 }));
      arrangeStats([]);

      await service.deleteReview(userId, reviewId.toString());

      expect(handler).toHaveBeenCalledWith(
        [{ type: 'REVIEW', ids: [reviewId] }],
        session,
      );
      // No visible review left: back to 0 ratings, average 0.
      expect(hotelsService.setReviewStats).toHaveBeenCalledWith(
        hotelId,
        0,
        0,
        session,
      );
    });

    it('deletes a review a moderator hid', async () => {
      reviewModel.findById.mockReturnValue(
        exec(stored({ moderation: { isHidden: true } })),
      );
      reviewModel.deleteOne.mockReturnValue(exec({ deletedCount: 1 }));
      arrangeStats([]);

      await expect(
        service.deleteReview(userId, reviewId.toString()),
      ).resolves.toBeUndefined();
    });

    it("returns 403 for someone else's review and deletes nothing", async () => {
      reviewModel.findById.mockReturnValue(
        exec(stored({ authorUserId: new Types.ObjectId() })),
      );

      await expect(
        service.deleteReview(userId, reviewId.toString()),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(reviewModel.deleteOne).not.toHaveBeenCalled();
    });

    it('returns 404 when a parallel delete got there first', async () => {
      const handler = jest.fn();
      service.onContentRemoved(handler);
      reviewModel.findById.mockReturnValue(exec(stored()));
      reviewModel.deleteOne.mockReturnValue(exec({ deletedCount: 0 }));

      await expect(
        service.deleteReview(userId, reviewId.toString()),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(handler).not.toHaveBeenCalled();
      expect(hotelsService.setReviewStats).not.toHaveBeenCalled();
    });
  });

  describe('findReviewForBooking', () => {
    it("returns the reservation's review, hidden or not, or null", async () => {
      reviewModel.findOne.mockReturnValueOnce(
        exec(stored({ moderation: { isHidden: true } })),
      );
      reviewModel.findOne.mockReturnValueOnce(exec(null));

      await expect(service.findReviewForBooking(bookingId)).resolves.toEqual(
        expect.objectContaining({ id: reviewId.toString(), isHidden: true }),
      );
      await expect(service.findReviewForBooking(bookingId)).resolves.toBeNull();
    });
  });

  describe('findReviewForModeration', () => {
    it('quotes the rating when there is no written review', async () => {
      reviewModel.findById.mockReturnValue(exec(stored({ text: null })));

      await expect(
        service.findReviewForModeration(reviewId.toString()),
      ).resolves.toMatchObject({ excerpt: 'Rating 4/5', isReportable: true });
    });
  });

  it('never throws ConflictException for a plain write error', async () => {
    arrangeBooking(BookingStatus.COMPLETED);
    reviewModel.exists.mockReturnValue(exec(null));
    reviewModel.create.mockRejectedValue(new Error('boom'));

    await expect(
      service.createReview(userId, bookingId.toString(), { rating: 5 }),
    ).rejects.not.toBeInstanceOf(ConflictException);
  });
});
