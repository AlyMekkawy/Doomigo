import { GUARDS_METADATA } from '@nestjs/common/constants';
import { HttpException } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Types } from 'mongoose';

import { BookingStatus } from '../../common/enums/shared.enums';
import { Role } from '../../common/enums/shared.enums';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { HotelsService } from '../hotels/hotels.service';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import { UsersService } from '../users/users.service';
import { CreateReviewDto } from './dto/create-review.dto';
import { UpdateReviewDto } from './dto/update-review.dto';
import { HotelBookingsService, stayEndsAt } from './hotel-bookings.service';
import { HotelReviewsController } from './hotel-reviews.controller';
import { HotelBooking } from './schemas/hotel-booking.schema';
import { Review } from './schemas/review.schema';

// The transaction runs its callback directly; the e2e suite covers real transactions.
jest.mock('../../common/database/with-transaction', () => ({
  withTransaction: (_connection: unknown, fn: (session: unknown) => unknown) =>
    fn({ id: 'session' }),
}));

const query = (value: unknown) => {
  const chain = {
    select: () => chain,
    lean: () => chain,
    session: () => chain,
    exec: () => Promise.resolve(value),
  };
  return chain;
};

const httpCode = async (promise: Promise<unknown>) => {
  const error = (await promise.catch((caught: unknown) => caught)) as HttpException;
  expect(error).toBeInstanceOf(HttpException);
  return (error.getResponse() as { code: string }).code;
};

describe('stayEndsAt (HTL-23)', () => {
  it.each([
    // [check-out date, time, zone, UTC instant]
    ['2099-06-10', '12:00', 'Africa/Cairo', '2099-06-10T09:00:00.000Z'],
    ['2099-01-10', '11:00', 'Europe/London', '2099-01-10T11:00:00.000Z'],
    ['2099-01-10', '11:00', 'America/New_York', '2099-01-10T16:00:00.000Z'],
    ['2099-01-10', '10:00', 'Pacific/Kiritimati', '2099-01-09T20:00:00.000Z'],
  ])('%s %s in %s is %s', (date, time, zone, expected) => {
    expect(stayEndsAt(date, time, zone).toISOString()).toBe(expected);
  });

  it('a check-out time the clocks skip counts as one hour later', () => {
    // 2099-03-08: New York springs forward at 02:00 -> 03:00.
    expect(
      stayEndsAt('2099-03-08', '02:30', 'America/New_York').toISOString(),
    ).toBe('2099-03-08T07:30:00.000Z');
  });
});

describe('HotelBookingsService reviews and completion (HTL-23)', () => {
  const userId = new Types.ObjectId();
  const hotelId = new Types.ObjectId();
  const bookingId = new Types.ObjectId();
  const bookingModel = {
    find: jest.fn(),
    findOne: jest.fn(),
    updateOne: jest.fn(),
  };
  const reviewModel = {
    findOne: jest.fn(),
    create: jest.fn(),
    findOneAndUpdate: jest.fn(),
    findOneAndDelete: jest.fn(),
    aggregate: jest.fn(),
  };
  const hotelsService = { findStayTimes: jest.fn(), setReviewStats: jest.fn() };
  const notifications = { notify: jest.fn() };
  let service: HotelBookingsService;

  const owned = (status: BookingStatus) => ({
    _id: bookingId,
    userId,
    hotelId,
    status,
  });

  beforeEach(async () => {
    jest.resetAllMocks();
    reviewModel.aggregate.mockReturnValue(query([{ count: 2, avg: 3.25 }]));
    hotelsService.findStayTimes.mockResolvedValue(
      new Map([
        [
          hotelId.toString(),
          { name: 'Nile Palace', timeZone: 'Africa/Cairo', checkOutTime: '12:00' },
        ],
      ]),
    );
    const module = await Test.createTestingModule({
      providers: [
        HotelBookingsService,
        { provide: getModelToken(HotelBooking.name), useValue: bookingModel },
        { provide: getModelToken(Review.name), useValue: reviewModel },
        { provide: HotelsService, useValue: hotelsService },
        { provide: UsersService, useValue: {} },
        { provide: getConnectionToken(), useValue: {} },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();
    service = module.get(HotelBookingsService);
  });

  describe('completeEndedStays', () => {
    const candidate = (checkOutDate: string, snapshot?: object) => ({
      _id: bookingId,
      userId,
      hotelId,
      checkOutDate,
      policySnapshot: snapshot ?? null,
    });

    it('completes a stay once its check-out time in the hotel zone has passed, and notifies once', async () => {
      bookingModel.find.mockReturnValue(query([candidate('2099-06-10')]));
      bookingModel.updateOne.mockReturnValue(query({ modifiedCount: 1 }));

      // 12:00 Cairo = 09:00 UTC.
      await expect(
        service.completeEndedStays(new Date('2099-06-10T09:00:00Z')),
      ).resolves.toBe(1);
      expect(bookingModel.updateOne).toHaveBeenCalledWith(
        { _id: bookingId, status: BookingStatus.CONFIRMED },
        {
          $set: {
            status: BookingStatus.COMPLETED,
            completedAt: new Date('2099-06-10T09:00:00Z'),
          },
        },
      );
      expect(notifications.notify).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          type: NotificationType.REVIEW_ELIGIBLE,
          payload: { bookingType: 'HOTEL', bookingId: bookingId.toString() },
        }),
      );
    });

    it('does not complete before the check-out time', async () => {
      bookingModel.find.mockReturnValue(query([candidate('2099-06-10')]));

      await expect(
        service.completeEndedStays(new Date('2099-06-10T08:59:00Z')),
      ).resolves.toBe(0);
      expect(bookingModel.updateOne).not.toHaveBeenCalled();
    });

    it("uses the accepted policy's check-out time over the hotel's current one", async () => {
      bookingModel.find.mockReturnValue(
        query([
          candidate('2099-06-10', {
            checkOutTime: '08:00',
            timeZone: 'Africa/Cairo',
          }),
        ]),
      );
      bookingModel.updateOne.mockReturnValue(query({ modifiedCount: 1 }));

      // 08:00 Cairo = 05:00 UTC; the hotel's current 12:00 would not have passed.
      await expect(
        service.completeEndedStays(new Date('2099-06-10T05:00:00Z')),
      ).resolves.toBe(1);
    });

    it('a parallel sweep that lost the conditional update sends nothing', async () => {
      bookingModel.find.mockReturnValue(query([candidate('2099-06-10')]));
      bookingModel.updateOne.mockReturnValue(query({ modifiedCount: 0 }));

      await expect(
        service.completeEndedStays(new Date('2099-06-11T00:00:00Z')),
      ).resolves.toBe(0);
      expect(notifications.notify).not.toHaveBeenCalled();
    });

    it('a notification failure does not undo the completion', async () => {
      bookingModel.find.mockReturnValue(query([candidate('2099-06-10')]));
      bookingModel.updateOne.mockReturnValue(query({ modifiedCount: 1 }));
      notifications.notify.mockRejectedValue(new Error('mail down'));

      await expect(
        service.completeEndedStays(new Date('2099-06-11T00:00:00Z')),
      ).resolves.toBe(1);
    });
  });

  describe('createReview', () => {
    it('a stay that is not completed cannot be reviewed', async () => {
      bookingModel.findOne.mockReturnValue(query(owned(BookingStatus.CONFIRMED)));
      bookingModel.find.mockReturnValue(query([]));

      await expect(
        httpCode(
          service.createReview(userId.toString(), bookingId.toString(), {
            rating: 5,
          }),
        ),
      ).resolves.toBe('NOT_ELIGIBLE_FOR_REVIEW');
      expect(reviewModel.create).not.toHaveBeenCalled();
    });

    it("someone else's or an unknown reservation is a 404", async () => {
      bookingModel.findOne.mockReturnValue(query(null));

      await expect(
        httpCode(
          service.createReview(userId.toString(), bookingId.toString(), {
            rating: 5,
          }),
        ),
      ).resolves.toBe('NOT_FOUND');
      await expect(
        httpCode(service.createReview(userId.toString(), 'nope', { rating: 5 })),
      ).resolves.toBe('NOT_FOUND');
    });

    it('creates the review and recomputes the rating in the same transaction', async () => {
      bookingModel.findOne.mockReturnValue(query(owned(BookingStatus.COMPLETED)));
      const now = new Date();
      reviewModel.create.mockResolvedValue([
        {
          toObject: () => ({
            _id: new Types.ObjectId(),
            hotelBookingId: bookingId,
            hotelId,
            rating: 4,
            text: null,
            createdAt: now,
          }),
        },
      ]);

      const view = await service.createReview(
        userId.toString(),
        bookingId.toString(),
        { rating: 4 },
      );

      expect(reviewModel.create).toHaveBeenCalledWith(
        [
          {
            hotelBookingId: bookingId,
            hotelId,
            authorUserId: userId,
            rating: 4,
            text: null,
          },
        ],
        { session: { id: 'session' } },
      );
      expect(hotelsService.setReviewStats).toHaveBeenCalledWith(
        hotelId,
        2,
        3.3,
        { id: 'session' },
      );
      expect(view).toMatchObject({ rating: 4, text: null, editedAt: null });
    });

    it('a second review of the same reservation: 409 ALREADY_REVIEWED', async () => {
      bookingModel.findOne.mockReturnValue(query(owned(BookingStatus.COMPLETED)));
      reviewModel.create.mockRejectedValue(
        Object.assign(new Error('E11000'), { code: 11000 }),
      );

      await expect(
        httpCode(
          service.createReview(userId.toString(), bookingId.toString(), {
            rating: 4,
          }),
        ),
      ).resolves.toBe('ALREADY_REVIEWED');
    });
  });

  describe('updateReview and deleteReview', () => {
    it('an empty edit is a 400', async () => {
      await expect(
        httpCode(service.updateReview(userId.toString(), bookingId.toString(), {})),
      ).resolves.toBe('VALIDATION_FAILED');
    });

    it('edits only the sent fields, stamps editedAt and recomputes', async () => {
      bookingModel.findOne.mockReturnValue(query(owned(BookingStatus.COMPLETED)));
      reviewModel.findOneAndUpdate.mockReturnValue(
        query({
          _id: new Types.ObjectId(),
          hotelBookingId: bookingId,
          hotelId,
          rating: 2,
          text: 'ok',
          createdAt: new Date(),
          editedAt: new Date(),
        }),
      );

      await service.updateReview(userId.toString(), bookingId.toString(), {
        rating: 2,
      });

      expect(reviewModel.findOneAndUpdate).toHaveBeenCalledWith(
        { hotelBookingId: bookingId, authorUserId: userId },
        { $set: { rating: 2, editedAt: expect.any(Date) } },
        expect.objectContaining({ session: { id: 'session' } }),
      );
      expect(hotelsService.setReviewStats).toHaveBeenCalled();
    });

    it('no review to edit or delete: 404, nothing recomputed', async () => {
      bookingModel.findOne.mockReturnValue(query(owned(BookingStatus.COMPLETED)));
      reviewModel.findOneAndUpdate.mockReturnValue(query(null));
      reviewModel.findOneAndDelete.mockReturnValue(query(null));

      await expect(
        httpCode(
          service.updateReview(userId.toString(), bookingId.toString(), {
            rating: 3,
          }),
        ),
      ).resolves.toBe('NOT_FOUND');
      await expect(
        httpCode(service.deleteReview(userId.toString(), bookingId.toString())),
      ).resolves.toBe('NOT_FOUND');
      expect(hotelsService.setReviewStats).not.toHaveBeenCalled();
    });

    it('deleting recomputes the rating', async () => {
      bookingModel.findOne.mockReturnValue(query(owned(BookingStatus.COMPLETED)));
      reviewModel.findOneAndDelete.mockReturnValue(query({ hotelId }));
      reviewModel.aggregate.mockReturnValue(query([]));

      await service.deleteReview(userId.toString(), bookingId.toString());

      expect(hotelsService.setReviewStats).toHaveBeenCalledWith(
        hotelId,
        0,
        0,
        { id: 'session' },
      );
    });
  });
});

describe('review DTOs (HTL-23)', () => {
  const check = async (cls: new () => object, plain: object) => {
    const dto = plainToInstance(cls, plain);
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    return { dto: dto as Record<string, unknown>, fields: errors.map((e) => e.property) };
  };

  it.each([
    [{ rating: 1 }],
    [{ rating: 5, text: 'Great' }],
    [{ rating: 3, text: 'x'.repeat(1000) }],
  ])('accepts %j', async (body) => {
    expect((await check(CreateReviewDto, body)).fields).toEqual([]);
  });

  it.each([
    ['rating', {}],
    ['rating', { rating: 0 }],
    ['rating', { rating: 6 }],
    ['rating', { rating: 4.5 }],
    ['rating', { rating: '5' }],
    ['text', { rating: 4, text: 'x'.repeat(1001) }],
    ['text', { rating: 4, text: 42 }],
  ])('rejects %s: %j', async (field, body) => {
    expect((await check(CreateReviewDto, body)).fields).toEqual([field]);
  });

  it('trims the text and treats an empty one as no text', async () => {
    expect((await check(CreateReviewDto, { rating: 4, text: '  Nice  ' })).dto.text).toBe('Nice');
    expect((await check(CreateReviewDto, { rating: 4, text: '   ' })).dto.text).toBeNull();
    // 1000 characters after trimming are fine.
    expect(
      (await check(CreateReviewDto, { rating: 4, text: ` ${'x'.repeat(1000)} ` }))
        .fields,
    ).toEqual([]);
  });

  it('an edit may clear the text with null', async () => {
    const { dto, fields } = await check(UpdateReviewDto, { text: null });
    expect(fields).toEqual([]);
    expect(dto.text).toBeNull();
  });
});

describe('HotelReviewsController (HTL-23)', () => {
  it('every route needs a session and the traveler role', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, HotelReviewsController)).toEqual([
      JwtAuthGuard,
      RolesGuard,
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, HotelReviewsController)).toEqual([
      Role.TRAVELER,
    ]);
  });
});
