import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import {
  ClientSession,
  Connection,
  Model,
  QueryFilter,
  Types,
  isValidObjectId,
} from 'mongoose';

import { withTransaction } from '../../common/database/with-transaction';
import type { Paginated } from '../../common/dto/pagination-query.dto';
import { BookingStatus } from '../../common/enums/shared.enums';
import type {
  ModerationDeleteResult,
  ModerationHideInput,
  ModerationTarget,
} from '../../common/moderation/moderation-target';
import { COMPLETION_SWEEP_CRON } from '../../config/business.constants';
import { canTransition } from '../flight-bookings/booking-lifecycle';
import { localDateTimeToUtc } from '../flights/utils/flight-time.util';
import { AvailabilityStatus } from '../hotels/hotels.enums';
import { HotelsService, roomHasBeenReserved } from '../hotels/hotels.service';
import type { HotelDetails } from '../hotels/hotels.service';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import { BookingType } from '../payments/payments.enums';
import { AccountStatus } from '../users/users.enums';
import { DELETED_USER_NAME, UsersService } from '../users/users.service';
import { CreateReviewDto } from './dto/create-review.dto';
import { GetAvailabilityQueryDto } from './dto/get-availability-query.dto';
import { GetHotelDetailsQueryDto } from './dto/get-hotel-details-query.dto';
import { UpdateReviewDto } from './dto/update-review.dto';
import { HotelBooking } from './schemas/hotel-booking.schema';
import { Review } from './schemas/review.schema';

// HTL-23: the caller's own review of one of their reservations.
export interface OwnReviewView {
  id: string;
  reservationId: string;
  hotelId: string;
  rating: number;
  text: string | null;
  createdAt: Date;
  editedAt: Date | null;
}

interface StoredOwnReview {
  _id: Types.ObjectId;
  hotelBookingId: Types.ObjectId;
  hotelId: Types.ObjectId;
  rating: number;
  text?: string | null;
  createdAt: Date;
  editedAt?: Date | null;
}

const toOwnReviewView = (review: StoredOwnReview): OwnReviewView => ({
  id: review._id.toString(),
  reservationId: review.hotelBookingId.toString(),
  hotelId: review.hotelId.toString(),
  rating: review.rating,
  text: review.text ?? null,
  createdAt: review.createdAt,
  editedAt: review.editedAt ?? null,
});

// HTL-23: the reservation a review is about; anyone else's looks missing (ACC-11).
const reservationNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Reservation not found',
  });

const reviewNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'You have not reviewed this reservation',
  });

// HTL-23: "per Completed reservation".
const notEligibleForReview = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'NOT_ELIGIBLE_FOR_REVIEW',
    message: 'Only a completed stay can be reviewed',
  });

// HTL-23: "one rating ... per Completed reservation, regardless of the number of rooms".
const alreadyReviewed = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'ALREADY_REVIEWED',
    message: 'You have already reviewed this stay; edit or delete that review',
  });

const nothingToUpdate = () =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    details: { body: ['Send rating, text or both'] },
  });

const isDuplicateKey = (error: unknown): boolean =>
  (error as { code?: number } | null)?.code === 11000;

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

// HTL-23: the instant a stay ends: its check-out date at the hotel's check-out time, in the
// hotel's time zone (SCHEMA.md §7.1). A check-out time the clocks skip that day (spring
// forward) counts as one hour later.
export const stayEndsAt = (
  checkOutDate: string,
  checkOutTime: string,
  timeZone: string,
): Date => {
  try {
    return localDateTimeToUtc(`${checkOutDate}T${checkOutTime}`, timeZone);
  } catch {
    const [hour, minute] = checkOutTime.split(':').map(Number);
    const later = `${String((hour + 1) % 24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    return localDateTimeToUtc(`${checkOutDate}T${later}`, timeZone);
  }
};

interface CompletionCandidate {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  hotelId: Types.ObjectId;
  checkOutDate: string;
  policySnapshot?: { checkOutTime: string; timeZone: string } | null;
}

export interface HotelReviewResponse {
  id: string;
  rating: number;
  // HTL-23: null when the guest left only a rating.
  text: string | null;
  // ACC-12: "Deleted user" when the reviewer's account is deactivated.
  authorName: string;
  createdAt: Date;
  editedAt: Date | null;
}

export interface HotelDetailsWithReviews extends HotelDetails {
  reviews: Paginated<HotelReviewResponse>;
}

interface StoredReview {
  _id: Types.ObjectId;
  authorUserId: Types.ObjectId;
  rating: number;
  text?: string | null;
  createdAt: Date;
  editedAt?: Date | null;
}

export interface AdminHotelBookingFilter {
  status?: BookingStatus;
  createdFrom?: Date; // inclusive
  createdBefore?: Date; // exclusive
  take: number; // the newest `take` bookings are returned
}

// ACC-17: one hotel booking as shown in the admin booking list.
export interface AdminHotelBookingRow {
  id: string;
  userId: string;
  hotelId: string;
  reference: string | null;
  checkInDate: string;
  checkOutDate: string;
  amount: { totalMinor: number; currency: string };
  status: BookingStatus;
  createdAt: Date;
}

interface StoredAdminHotelBooking {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  hotelId: Types.ObjectId;
  bookingReference: string | null;
  checkInDate: string;
  checkOutDate: string;
  priceSnapshot: { totalMinor: number; currency: string };
  status: BookingStatus;
  createdAt: Date;
}

export type ViewedNightStatus = 'AVAILABLE' | 'BOOKED' | 'BLOCKED';

export interface ViewedNight {
  localDate: string;
  status: ViewedNightStatus;
  reservationReference: string | null;
  blockedReason: string | null;
}

export interface HotelAvailabilityView {
  hotelId: string;
  startDate: string;
  endDate: string;
  rooms: {
    roomId: string;
    roomNumber: string;
    roomType: string;
    nights: ViewedNight[];
  }[];
}

@Injectable()
export class HotelBookingsService {
  private readonly logger = new Logger(HotelBookingsService.name);

  constructor(
    @InjectModel(HotelBooking.name)
    private readonly hotelBookingModel: Model<HotelBooking>,
    @InjectModel(Review.name) private readonly reviewModel: Model<Review>,
    private readonly hotelsService: HotelsService,
    private readonly usersService: UsersService,
    @InjectConnection() private readonly connection: Connection,
    private readonly notificationsService: NotificationsService,
  ) {}

  // ---------- HTL-23: completion ----------

  // HTL-23: "A Confirmed reservation becomes Completed once its check-out date has passed":
  // at the check-out time of that date in the hotel's time zone (SCHEMA.md §7.1), taken from
  // the policies accepted before payment (PAY-02), or the hotel's current ones. Each is a
  // conditional CONFIRMED -> COMPLETED (GEN-11), so parallel sweeps complete it once; that call
  // sends the REVIEW_ELIGIBLE notification. Returns how many this call completed.
  async completeEndedStays(
    now = new Date(),
    only?: Types.ObjectId,
  ): Promise<number> {
    if (!canTransition(BookingStatus.CONFIRMED, BookingStatus.COMPLETED)) {
      throw new Error('GEN-11 no longer allows CONFIRMED -> COMPLETED');
    }
    // No time zone is more than 14 hours ahead of UTC, so a stay checking out after tomorrow
    // (UTC) cannot have ended yet.
    const horizon = new Date(now.getTime() + MS_PER_DAY)
      .toISOString()
      .slice(0, 10);
    const due = await this.hotelBookingModel
      .find({
        ...(only && { _id: only }),
        status: BookingStatus.CONFIRMED,
        checkOutDate: { $lte: horizon },
      })
      .select({
        userId: 1,
        hotelId: 1,
        checkOutDate: 1,
        'policySnapshot.checkOutTime': 1,
        'policySnapshot.timeZone': 1,
      })
      .lean<CompletionCandidate[]>()
      .exec();
    if (due.length === 0) return 0;

    const hotels = await this.hotelsService.findStayTimes(
      due.map((booking) => booking.hotelId.toString()),
    );
    let completed = 0;
    for (const booking of due) {
      try {
        const hotel = hotels.get(booking.hotelId.toString());
        const times = booking.policySnapshot?.checkOutTime
          ? booking.policySnapshot
          : hotel;
        if (!times) continue;
        const endsAt = stayEndsAt(
          booking.checkOutDate,
          times.checkOutTime,
          times.timeZone,
        );
        if (endsAt.getTime() > now.getTime()) continue;
        if (await this.completeOne(booking, now, hotel?.name ?? null)) {
          completed += 1;
        }
      } catch (error) {
        this.logger.error(
          `Hotel reservation ${booking._id.toString()} could not be completed; it is retried on the next sweep`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return completed;
  }

  // COMPLETION_SWEEP_CRON (hourly). Only scheduled when ScheduleModule is registered, which
  // AppModule skips in tests; tests call completeEndedStays directly.
  @Cron(COMPLETION_SWEEP_CRON)
  async runScheduledCompletion(): Promise<void> {
    await this.completeEndedStays();
  }

  private async completeOne(
    booking: CompletionCandidate,
    now: Date,
    hotelName: string | null,
  ): Promise<boolean> {
    const result = await this.hotelBookingModel
      .updateOne(
        { _id: booking._id, status: BookingStatus.CONFIRMED },
        { $set: { status: BookingStatus.COMPLETED, completedAt: now } },
      )
      .exec();
    if (result.modifiedCount !== 1) return false;

    try {
      await this.notificationsService.notify(booking.userId, {
        type: NotificationType.REVIEW_ELIGIBLE,
        title: 'How was your stay?',
        message: `Your stay${hotelName ? ` at ${hotelName}` : ''} has ended. You can now rate it and leave a review.`,
        payload: {
          bookingType: BookingType.HOTEL,
          bookingId: booking._id.toString(),
        },
      });
    } catch (error) {
      this.logger.error(
        `Hotel reservation ${booking._id.toString()} was completed, but its notification failed`,
        error instanceof Error ? error.stack : String(error),
      );
    }
    return true;
  }

  // ---------- HTL-23: reviews ----------

  async getOwnReview(userId: string, bookingId: string): Promise<OwnReviewView> {
    const booking = await this.findOwnedReservation(userId, bookingId);
    const review = await this.reviewModel
      .findOne({ hotelBookingId: booking._id, authorUserId: booking.userId })
      .lean<StoredOwnReview>()
      .exec();
    if (!review) throw reviewNotFound();
    return toOwnReviewView(review);
  }

  // HTL-23: "submit one rating (1-5) and an optional review (max 1000 characters) per
  // Completed reservation, regardless of the number of rooms". A stay that has ended is
  // completed first, so the guest need not wait for the hourly sweep. The review and the
  // hotel's recomputed rating are written in one transaction.
  async createReview(
    userId: string,
    bookingId: string,
    dto: CreateReviewDto,
  ): Promise<OwnReviewView> {
    const booking = await this.findOwnedReservation(userId, bookingId);
    if (booking.status === BookingStatus.CONFIRMED) {
      await this.completeEndedStays(new Date(), booking._id);
    }
    const current = await this.findOwnedReservation(userId, bookingId);
    if (current.status !== BookingStatus.COMPLETED) throw notEligibleForReview();

    try {
      const created = await withTransaction(this.connection, async (session) => {
        const [review] = await this.reviewModel.create(
          [
            {
              hotelBookingId: current._id,
              hotelId: current.hotelId,
              authorUserId: current.userId,
              rating: dto.rating,
              text: dto.text ?? null,
            },
          ],
          { session },
        );
        await this.recomputeHotelRating(current.hotelId, session);
        return review.toObject() as unknown as StoredOwnReview;
      });
      return toOwnReviewView(created);
    } catch (error) {
      if (isDuplicateKey(error)) throw alreadyReviewed();
      throw error;
    }
  }

  // HTL-23: "later edit ... it. The hotel's average rating is recalculated accordingly."
  // text: null removes the written review and keeps the rating.
  async updateReview(
    userId: string,
    bookingId: string,
    dto: UpdateReviewDto,
  ): Promise<OwnReviewView> {
    if (dto.rating === undefined && dto.text === undefined) {
      throw nothingToUpdate();
    }
    const booking = await this.findOwnedReservation(userId, bookingId);
    const set: Record<string, unknown> = { editedAt: new Date() };
    if (dto.rating !== undefined) set.rating = dto.rating;
    if (dto.text !== undefined) set.text = dto.text;

    const updated = await withTransaction(this.connection, async (session) => {
      const review = await this.reviewModel
        .findOneAndUpdate(
          { hotelBookingId: booking._id, authorUserId: booking.userId },
          { $set: set },
          { session, new: true, runValidators: true },
        )
        .lean<StoredOwnReview>()
        .exec();
      if (!review) return null;
      await this.recomputeHotelRating(review.hotelId, session);
      return review;
    });
    if (!updated) throw reviewNotFound();
    return toOwnReviewView(updated);
  }

  // HTL-23: "... or delete it", with the hotel's rating recalculated.
  async deleteReview(userId: string, bookingId: string): Promise<void> {
    const booking = await this.findOwnedReservation(userId, bookingId);
    const deleted = await withTransaction(this.connection, async (session) => {
      const review = await this.reviewModel
        .findOneAndDelete(
          { hotelBookingId: booking._id, authorUserId: booking.userId },
          { session, projection: { hotelId: 1 } },
        )
        .lean<{ hotelId: Types.ObjectId }>()
        .exec();
      if (!review) return false;
      await this.recomputeHotelRating(review.hotelId, session);
      return true;
    });
    if (!deleted) throw reviewNotFound();
  }

  // The caller's own reservation; anyone else's, unknown or malformed → the same 404 (ACC-11).
  private async findOwnedReservation(
    userId: string,
    id: string,
  ): Promise<{
    _id: Types.ObjectId;
    userId: Types.ObjectId;
    hotelId: Types.ObjectId;
    status: BookingStatus;
  }> {
    if (!isValidObjectId(id)) throw reservationNotFound();
    const booking = await this.hotelBookingModel
      .findOne({ _id: id, userId: new Types.ObjectId(userId) })
      .select({ userId: 1, hotelId: 1, status: 1 })
      .lean<{
        _id: Types.ObjectId;
        userId: Types.ObjectId;
        hotelId: Types.ObjectId;
        status: BookingStatus;
      }>()
      .exec();
    if (!booking) throw reservationNotFound();
    return booking;
  }

  // GEN-09 / GEN-10: moderation entry points for the administration module.
  async findReviewForModeration(id: string): Promise<ModerationTarget | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const review = await this.reviewModel
      .findById(id, { authorUserId: 1, rating: 1, text: 1, 'moderation.isHidden': 1 })
      .lean<{
        _id: Types.ObjectId;
        authorUserId: Types.ObjectId;
        rating: number;
        text?: string | null;
        moderation?: { isHidden?: boolean };
      }>()
      .exec();
    if (!review) return null;
    const isHidden = review.moderation?.isHidden ?? false;
    return {
      id: review._id,
      ownerId: review.authorUserId,
      // HTL-23: a review may be a rating only.
      excerpt: review.text ?? `Rating: ${review.rating}/5`,
      isHidden,
      isReportable: !isHidden,
    };
  }

  async hideReview(
    id: string,
    { adminId, reason }: ModerationHideInput,
    session: ClientSession,
  ): Promise<boolean> {
    const review = await this.reviewModel
      .findOneAndUpdate(
        { _id: id, 'moderation.isHidden': { $ne: true } },
        {
          $set: {
            'moderation.isHidden': true,
            'moderation.hiddenAt': new Date(),
            'moderation.hiddenBy': new Types.ObjectId(adminId),
            'moderation.reason': reason ?? null,
          },
        },
        { session, projection: { hotelId: 1 } },
      )
      .lean<{ hotelId: Types.ObjectId }>()
      .exec();
    if (!review) return false;
    await this.recomputeHotelRating(review.hotelId, session);
    return true;
  }

  async removeReviewForModeration(
    id: string,
    session: ClientSession,
  ): Promise<ModerationDeleteResult | null> {
    const review = await this.reviewModel
      .findOneAndDelete({ _id: id }, { session, projection: { hotelId: 1 } })
      .lean<{ hotelId: Types.ObjectId }>()
      .exec();
    if (!review) return null;
    await this.recomputeHotelRating(review.hotelId, session);
    return {};
  }

  // The hotel's avgRating and reviewCount count visible reviews only (review.schema.ts).
  private async recomputeHotelRating(
    hotelId: Types.ObjectId,
    session: ClientSession,
  ): Promise<void> {
    const [stats] = await this.reviewModel
      .aggregate<{ count: number; avg: number }>([
        { $match: { hotelId, 'moderation.isHidden': { $ne: true } } },
        { $group: { _id: null, count: { $sum: 1 }, avg: { $avg: '$rating' } } },
      ])
      .session(session)
      .exec();
    await this.hotelsService.setReviewStats(
      hotelId,
      stats?.count ?? 0,
      stats ? Math.round(stats.avg * 10) / 10 : 0,
      session,
    );
  }

  async getHotelDetails(
    id: string,
    query: GetHotelDetailsQueryDto,
  ): Promise<HotelDetailsWithReviews> {
    const { checkInDate, checkOutDate, page, limit } = query;
    const stay =
      checkInDate && checkOutDate ? { checkInDate, checkOutDate } : undefined;

    const hotel = await this.hotelsService.getDetails(id, stay);
    const reviews = await this.listVisibleReviews(id, page, limit);

    return { ...hotel, reviews };
  }

  // HTL-08: HELD nights show as BOOKED; their reference is null until payment confirms.
  async viewAvailability(
    hotelId: string,
    moderatorUserId: string,
    { startDate, endDate }: GetAvailabilityQueryDto,
  ): Promise<HotelAvailabilityView> {
    const rooms = await this.hotelsService.listRoomNights(
      hotelId,
      moderatorUserId,
      startDate,
      endDate,
    );

    const bookingIds = rooms.flatMap((room) =>
      room.nights.flatMap((night) => (night.bookingId ? [night.bookingId] : [])),
    );
    const bookings = bookingIds.length
      ? await this.hotelBookingModel
          .find({ _id: { $in: bookingIds } })
          .select({ bookingReference: 1 })
          .lean<{ _id: Types.ObjectId; bookingReference?: string | null }[]>()
          .exec()
      : [];
    const references = new Map(
      bookings.map((booking) => [
        booking._id.toString(),
        booking.bookingReference ?? null,
      ]),
    );

    return {
      hotelId,
      startDate,
      endDate,
      rooms: rooms.map((room) => ({
        roomId: room.roomId,
        roomNumber: room.roomNumber,
        roomType: room.roomType,
        nights: room.nights.map((night): ViewedNight => {
          const reserved =
            night.status === AvailabilityStatus.BOOKED ||
            night.status === AvailabilityStatus.HELD;
          const blocked = night.status === AvailabilityStatus.BLOCKED;
          return {
            localDate: night.localDate,
            status: reserved ? 'BOOKED' : blocked ? 'BLOCKED' : 'AVAILABLE',
            reservationReference:
              reserved && night.bookingId
                ? (references.get(night.bookingId.toString()) ?? null)
                : null,
            blockedReason: blocked ? night.blockedReason : null,
          };
        }),
      })),
    };
  }

  // HTL-06: a room that has ever been booked, in any status, can only be deactivated.
  async deleteRoom(
    hotelId: string,
    roomId: string,
    moderatorUserId: string,
  ): Promise<void> {
    const room = await this.hotelsService.findRoomForDeletion(
      hotelId,
      roomId,
      moderatorUserId,
    );

    const booked = await this.hotelBookingModel
      .exists({ 'rooms.roomId': room.roomId })
      .exec();
    if (booked) throw roomHasBeenReserved();

    await this.hotelsService.softDeleteRoom(hotelId, room);
  }

  private async listVisibleReviews(
    hotelId: string,
    page: number,
    limit: number,
  ): Promise<Paginated<HotelReviewResponse>> {
    const filter = { hotelId, 'moderation.isHidden': false };

    const [rows, total] = await Promise.all([
      this.reviewModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .select({
          authorUserId: 1,
          rating: 1,
          text: 1,
          createdAt: 1,
          editedAt: 1,
        })
        .lean<StoredReview[]>()
        .exec(),
      this.reviewModel.countDocuments(filter).exec(),
    ]);

    const authors = await this.usersService.findPublicAuthorsByIds(
      rows.map((row) => row.authorUserId.toString()),
    );
    // ACC-12: a deactivated (or missing) reviewer is shown as "Deleted user".
    const authorName = (userId: string) => {
      const author = authors.get(userId);
      return author && author.status !== AccountStatus.DEACTIVATED
        ? author.name
        : DELETED_USER_NAME;
    };

    return {
      items: rows.map((row) => ({
        id: row._id.toString(),
        rating: row.rating,
        text: row.text ?? null,
        authorName: authorName(row.authorUserId.toString()),
        createdAt: row.createdAt,
        editedAt: row.editedAt ?? null,
      })),
      page,
      limit,
      total,
    };
  }

  // ACC-17: read-only admin listing, newest booking first, with the matching total.
  async listForAdmin(
    filter: AdminHotelBookingFilter,
  ): Promise<{ rows: AdminHotelBookingRow[]; total: number }> {
    const query: QueryFilter<HotelBooking> = {};
    if (filter.status) query.status = filter.status;
    if (filter.createdFrom || filter.createdBefore) {
      query.createdAt = {
        ...(filter.createdFrom && { $gte: filter.createdFrom }),
        ...(filter.createdBefore && { $lt: filter.createdBefore }),
      };
    }

    const [rows, total] = await Promise.all([
      this.hotelBookingModel
        .find(query)
        .sort({ createdAt: -1, _id: -1 })
        .limit(filter.take)
        .select({
          userId: 1,
          hotelId: 1,
          bookingReference: 1,
          checkInDate: 1,
          checkOutDate: 1,
          'priceSnapshot.totalMinor': 1,
          'priceSnapshot.currency': 1,
          status: 1,
          createdAt: 1,
        })
        .lean<StoredAdminHotelBooking[]>()
        .exec(),
      this.hotelBookingModel.countDocuments(query).exec(),
    ]);

    return {
      rows: rows.map((row) => ({
        id: row._id.toString(),
        userId: row.userId.toString(),
        hotelId: row.hotelId.toString(),
        reference: row.bookingReference ?? null,
        checkInDate: row.checkInDate,
        checkOutDate: row.checkOutDate,
        amount: {
          totalMinor: row.priceSnapshot.totalMinor,
          currency: row.priceSnapshot.currency,
        },
        status: row.status,
        createdAt: row.createdAt,
      })),
      total,
    };
  }

  // ACC-15: travelers whose Confirmed stay at this hotel has not ended yet (check-out
  // today or later, as a YYYY-MM-DD date), to tell them the hotel was deactivated.
  async findUserIdsWithUpcomingStays(
    hotelId: string,
    today: string,
  ): Promise<Types.ObjectId[]> {
    return (await this.hotelBookingModel
      .distinct('userId', {
        hotelId: new Types.ObjectId(hotelId),
        status: BookingStatus.CONFIRMED,
        checkOutDate: { $gte: today },
      })
      .exec()) as Types.ObjectId[];
  }
}
