import { NotFoundException } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { HotelsService } from '../hotels/hotels.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AccountStatus } from '../users/users.enums';
import { DELETED_USER_NAME, UsersService } from '../users/users.service';
import { HotelBookingsService } from './hotel-bookings.service';
import { HotelBooking } from './schemas/hotel-booking.schema';
import { Review } from './schemas/review.schema';

// HTL-24: "view a hotel's average rating, number of ratings and reviews (newest first,
// paginated)". The e2e suite covers the real ordering, paging and filters.
describe('HotelBookingsService.listHotelReviews (HTL-24)', () => {
  let service: HotelBookingsService;
  const hotelId = new Types.ObjectId().toString();
  const author = new Types.ObjectId();
  const gone = new Types.ObjectId();

  const query = {
    sort: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn(),
  };
  const reviewModel = { find: jest.fn(), countDocuments: jest.fn() };
  const hotelsService = { findActiveSummariesByIds: jest.fn() };
  const usersService = { findPublicAuthorsByIds: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    for (const step of ['sort', 'skip', 'limit', 'select', 'lean'] as const) {
      query[step].mockReturnThis();
    }
    reviewModel.find.mockReturnValue(query);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HotelBookingsService,
        { provide: getModelToken(HotelBooking.name), useValue: {} },
        { provide: getModelToken(Review.name), useValue: reviewModel },
        { provide: HotelsService, useValue: hotelsService },
        { provide: UsersService, useValue: usersService },
        // HTL-26: the review-reply notification (not used by the list).
        { provide: NotificationsService, useValue: { notify: jest.fn() } },
        { provide: getConnectionToken(), useValue: {} },
      ],
    }).compile();

    service = module.get(HotelBookingsService);
  });

  it("returns the hotel's stored rating and count with one page of visible reviews, newest first", async () => {
    hotelsService.findActiveSummariesByIds.mockResolvedValue(
      new Map([[hotelId, { id: hotelId, avgRating: 4.5, reviewCount: 2 }]]),
    );
    const createdAt = new Date('2026-11-10T10:00:00Z');
    query.exec.mockResolvedValue([
      {
        _id: new Types.ObjectId(),
        authorUserId: author,
        rating: 5,
        text: 'Lovely',
        createdAt,
        editedAt: null,
      },
      {
        _id: new Types.ObjectId(),
        authorUserId: gone,
        rating: 4,
        createdAt,
      },
    ]);
    reviewModel.countDocuments.mockReturnValue({
      exec: jest.fn().mockResolvedValue(2),
    });
    usersService.findPublicAuthorsByIds.mockResolvedValue(
      new Map([
        [author.toString(), { name: 'Jane', status: AccountStatus.ACTIVE }],
        [gone.toString(), { name: 'Gone', status: AccountStatus.DEACTIVATED }],
      ]),
    );

    const page = await service.listHotelReviews(hotelId, {
      page: 2,
      limit: 5,
    });

    expect(page).toEqual({
      hotelId,
      avgRating: 4.5,
      reviewCount: 2,
      items: [
        expect.objectContaining({
          rating: 5,
          text: 'Lovely',
          authorName: 'Jane',
        }),
        expect.objectContaining({
          rating: 4,
          text: null,
          authorName: DELETED_USER_NAME,
          editedAt: null,
        }),
      ],
      page: 2,
      limit: 5,
      total: 2,
    });
    const filter = { hotelId, 'moderation.isHidden': false };
    expect(reviewModel.find).toHaveBeenCalledWith(filter);
    expect(reviewModel.countDocuments).toHaveBeenCalledWith(filter);
    expect(query.sort).toHaveBeenCalledWith({ createdAt: -1, _id: -1 });
    expect(query.skip).toHaveBeenCalledWith(5);
    expect(query.limit).toHaveBeenCalledWith(5);
  });

  it('keeps only reviews without a reply when unanswered is set (HTL-26)', async () => {
    hotelsService.findActiveSummariesByIds.mockResolvedValue(
      new Map([[hotelId, { id: hotelId, avgRating: 4.5, reviewCount: 9 }]]),
    );
    query.exec.mockResolvedValue([]);
    reviewModel.countDocuments.mockReturnValue({
      exec: jest.fn().mockResolvedValue(0),
    });
    usersService.findPublicAuthorsByIds.mockResolvedValue(new Map());

    const page = await service.listHotelReviews(hotelId, {
      page: 1,
      limit: 10,
      unanswered: true,
    });

    const filter = {
      hotelId,
      'moderation.isHidden': false,
      'replies.0': { $exists: false },
    };
    expect(reviewModel.find).toHaveBeenCalledWith(filter);
    expect(reviewModel.countDocuments).toHaveBeenCalledWith(filter);
    // The stats stay the hotel's; total counts the unanswered reviews.
    expect(page).toMatchObject({ avgRating: 4.5, reviewCount: 9, total: 0 });
  });

  it('is a 404 for an unknown, malformed or deactivated hotel, without reading reviews', async () => {
    // findActiveSummariesByIds leaves all three out.
    hotelsService.findActiveSummariesByIds.mockResolvedValue(new Map());

    for (const id of [hotelId, 'not-an-id']) {
      await expect(
        service.listHotelReviews(id, { page: 1, limit: 20 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    }
    expect(reviewModel.find).not.toHaveBeenCalled();
  });
});
