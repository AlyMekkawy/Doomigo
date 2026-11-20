import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { MAX_REPLIES_PER_REVIEW } from '../../config/business.constants';
import { HotelsService } from '../hotels/hotels.service';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import { UsersService } from '../users/users.service';
import { HotelBookingsService } from './hotel-bookings.service';
import { HotelBooking } from './schemas/hotel-booking.schema';
import { Review } from './schemas/review.schema';

// HTL-26: "allow a hotel moderator to reply to a review". The e2e suite covers the real
// conditional append and the routes.
describe('HotelBookingsService.replyToReview (HTL-26)', () => {
  let service: HotelBookingsService;
  const moderatorId = new Types.ObjectId().toString();
  const reviewId = new Types.ObjectId();
  const hotelId = new Types.ObjectId();
  const authorId = new Types.ObjectId();
  const now = new Date('2026-11-18T10:00:00Z');

  const read = (result: unknown) => ({
    select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(result),
  });
  const reviewModel = { findById: jest.fn(), updateOne: jest.fn() };
  const hotelsService = {
    assertManagedHotel: jest.fn(),
    findNamesByIds: jest.fn(),
  };
  const notificationsService = { notify: jest.fn() };

  const stored = (fields: Record<string, unknown> = {}) => ({
    _id: reviewId,
    hotelId,
    authorUserId: authorId,
    moderation: { isHidden: false },
    replies: [],
    ...fields,
  });
  const appended = (matchedCount: number) => ({
    exec: jest.fn().mockResolvedValue({ matchedCount }),
  });

  beforeEach(async () => {
    jest.resetAllMocks();
    hotelsService.assertManagedHotel.mockResolvedValue(undefined);
    hotelsService.findNamesByIds.mockResolvedValue(
      new Map([[hotelId.toString(), 'Nile Palace']]),
    );
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HotelBookingsService,
        { provide: getModelToken(HotelBooking.name), useValue: {} },
        { provide: getModelToken(Review.name), useValue: reviewModel },
        { provide: HotelsService, useValue: hotelsService },
        { provide: UsersService, useValue: {} },
        { provide: NotificationsService, useValue: notificationsService },
        { provide: getConnectionToken(), useValue: {} },
      ],
    }).compile();

    service = module.get(HotelBookingsService);
  });

  it("appends the reply for the review's hotel moderator and notifies the reviewer", async () => {
    reviewModel.findById.mockReturnValue(read(stored()));
    reviewModel.updateOne.mockReturnValue(appended(1));

    const reply = await service.replyToReview(
      moderatorId,
      reviewId.toString(),
      { text: 'Thank you' },
      now,
    );

    expect(reply).toEqual({
      id: expect.any(String),
      reviewId: reviewId.toString(),
      hotelId: hotelId.toString(),
      text: 'Thank you',
      createdAt: now,
    });
    // ACC-11: only a moderator of the review's own hotel.
    expect(hotelsService.assertManagedHotel).toHaveBeenCalledWith(
      hotelId.toString(),
      moderatorId,
    );
    // One conditional append: still visible and below the cap.
    const [filter, update] = reviewModel.updateOne.mock.calls[0] as [
      Record<string, unknown>,
      { $push: { replies: Record<string, unknown> } },
    ];
    expect(filter).toEqual({
      _id: reviewId,
      'moderation.isHidden': { $ne: true },
      [`replies.${MAX_REPLIES_PER_REVIEW - 1}`]: { $exists: false },
    });
    expect(update.$push.replies).toEqual({
      _id: new Types.ObjectId(reply.id),
      moderatorUserId: new Types.ObjectId(moderatorId),
      text: 'Thank you',
      createdAt: now,
    });
    expect(notificationsService.notify).toHaveBeenCalledWith(
      authorId,
      expect.objectContaining({
        type: NotificationType.REVIEW_REPLIED,
        title: 'Nile Palace replied to your review',
        payload: { providerType: 'HOTEL', providerId: hotelId.toString() },
      }),
    );
  });

  it('keeps the reply when the notification fails', async () => {
    reviewModel.findById.mockReturnValue(read(stored()));
    reviewModel.updateOne.mockReturnValue(appended(1));
    notificationsService.notify.mockRejectedValue(new Error('down'));

    await expect(
      service.replyToReview(moderatorId, reviewId.toString(), {
        text: 'Thanks',
      }),
    ).resolves.toMatchObject({ text: 'Thanks' });
  });

  it('is a 404 for a malformed, unknown or hidden review, before any moderator check', async () => {
    await expect(
      service.replyToReview(moderatorId, 'not-an-id', { text: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    for (const review of [null, stored({ moderation: { isHidden: true } })]) {
      reviewModel.findById.mockReturnValue(read(review));
      await expect(
        service.replyToReview(moderatorId, reviewId.toString(), {
          text: 'x',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    }
    expect(hotelsService.assertManagedHotel).not.toHaveBeenCalled();
    expect(reviewModel.updateOne).not.toHaveBeenCalled();
  });

  it("passes the moderator check's 403 / 404 through and writes nothing", async () => {
    reviewModel.findById.mockReturnValue(read(stored()));
    for (const error of [new ForbiddenException(), new NotFoundException()]) {
      hotelsService.assertManagedHotel.mockRejectedValueOnce(error);
      await expect(
        service.replyToReview(moderatorId, reviewId.toString(), {
          text: 'x',
        }),
      ).rejects.toBe(error);
    }
    expect(reviewModel.updateOne).not.toHaveBeenCalled();
    expect(notificationsService.notify).not.toHaveBeenCalled();
  });

  it('refuses a reply beyond the cap (409 REPLY_LIMIT_REACHED)', async () => {
    const full = Array.from({ length: MAX_REPLIES_PER_REVIEW }, () => ({
      _id: new Types.ObjectId(),
    }));
    reviewModel.findById.mockReturnValue(read(stored({ replies: full })));

    await expect(
      service.replyToReview(moderatorId, reviewId.toString(), { text: 'x' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(reviewModel.updateOne).not.toHaveBeenCalled();
  });

  it('tells apart why the append matched nothing: a parallel reply took the last slot (409), or the review went away (404)', async () => {
    reviewModel.updateOne.mockReturnValue(appended(0));

    reviewModel.findById
      .mockReturnValueOnce(read(stored()))
      .mockReturnValueOnce(read(stored()));
    await expect(
      service.replyToReview(moderatorId, reviewId.toString(), { text: 'x' }),
    ).rejects.toBeInstanceOf(ConflictException);

    reviewModel.findById
      .mockReturnValueOnce(read(stored()))
      .mockReturnValueOnce(read(null));
    await expect(
      service.replyToReview(moderatorId, reviewId.toString(), { text: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(notificationsService.notify).not.toHaveBeenCalled();
  });
});
