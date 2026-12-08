import {
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import {
  ClientSession,
  Connection,
  Model,
  QueryFilter,
  Types,
  isValidObjectId,
} from 'mongoose';

import {
  type BookingAnalyticsCounts,
  type BookingAnalyticsFilter,
  countersGroup,
  emptyCounts,
  keptRevenueExpr,
  periodMatch,
} from '../../common/booking/booking-analytics';
import type { LinkableBooking } from '../../common/booking/linkable-booking';
import { withTransaction } from '../../common/database/with-transaction';
import type { Paginated } from '../../common/dto/pagination-query.dto';
import { BookingStatus } from '../../common/enums/shared.enums';
import {
  hiddenItemsFilter,
  type Viewer,
} from '../../common/moderation/hidden-visibility';
import type {
  ContentRemovedHandler,
  ModerationDeleteResult,
  ModerationHideInput,
  ModerationTarget,
} from '../../common/moderation/moderation-target';
import {
  MAX_REPLIES_PER_REVIEW,
  MAX_REVIEW_RATING,
} from '../../config/business.constants';
import { AvailabilityStatus } from '../hotels/hotels.enums';
import { HotelsService, roomHasBeenReserved } from '../hotels/hotels.service';
import type { HotelDetails } from '../hotels/hotels.service';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import { AccountStatus, ProviderType } from '../users/users.enums';
import { DELETED_USER_NAME, UsersService } from '../users/users.service';
import { CreateReviewReplyDto } from './dto/create-review-reply.dto';
import { CreateReviewDto } from './dto/create-review.dto';
import { UpdateReviewDto } from './dto/update-review.dto';
import { GetAvailabilityQueryDto } from './dto/get-availability-query.dto';
import { GetHotelDetailsQueryDto } from './dto/get-hotel-details-query.dto';
import {
  ListHotelReservationsQueryDto,
  MODERATOR_VISIBLE_STATUSES,
} from './dto/list-hotel-reservations-query.dto';
import { HotelBooking } from './schemas/hotel-booking.schema';
import { Review } from './schemas/review.schema';

const MONGO_DUPLICATE_KEY = 11000;

// ---------- HTL-23 errors ----------

// ACC-11: someone else's reservation is the same 404 as an unknown one.
const reservationNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Reservation not found',
  });

// HTL-23: only a Completed reservation (its check-out has passed) can be reviewed.
const reservationNotCompleted = (status: BookingStatus) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'RESERVATION_NOT_COMPLETED',
    message: `The reservation is ${status.toLowerCase().replace('_', ' ')}; only a completed stay can be reviewed`,
  });

// HTL-23: "one rating ... per Completed reservation, regardless of the number of rooms".
const reviewAlreadyExists = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'REVIEW_ALREADY_EXISTS',
    message: 'This reservation already has a review; edit or delete it instead',
  });

// HTL-24: the same answer as the hotel page for an unknown, malformed or deactivated hotel.
const hotelNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Hotel not found',
  });

const reviewNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Review not found',
  });

// The review exists and is public, but belongs to someone else (as for comments, BLG-07).
const reviewForbidden = () =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'FORBIDDEN',
    message: 'You can only change your own reviews',
  });

// GEN-10: the author still sees a review an admin hid, but cannot edit it.
const hiddenReviewLocked = () =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'FORBIDDEN',
    message:
      'A review hidden by a moderator cannot be edited; you can delete it',
  });

// ---------- HTL-26 errors ----------

// HTL-26: a review's reply thread is capped (MAX_REPLIES_PER_REVIEW).
const replyLimitReached = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'REPLY_LIMIT_REACHED',
    message: `This review already has ${MAX_REPLIES_PER_REVIEW} replies`,
  });

const isDuplicateKey = (error: unknown): boolean =>
  (error as { code?: number } | null)?.code === MONGO_DUPLICATE_KEY;

// HTL-26: one of the hotel's replies to a review, as everyone sees it. The moderator who wrote
// it is never shown; the reply speaks for the hotel.
export interface ReviewReplyView {
  id: string;
  text: string;
  createdAt: Date;
}

// HTL-26: what POST /api/reviews/:id/reply returns.
export interface CreatedReviewReplyView extends ReviewReplyView {
  reviewId: string;
  hotelId: string;
}

interface StoredReply {
  _id: Types.ObjectId;
  text: string;
  createdAt: Date;
}

const toReplyViews = (replies: StoredReply[] | undefined): ReviewReplyView[] =>
  (replies ?? []).map((reply) => ({
    id: reply._id.toString(),
    text: reply.text,
    createdAt: reply.createdAt,
  }));

// HTL-23: a review as its author sees it (POST, PATCH, and the reservation's details).
export interface ReviewView {
  id: string;
  hotelBookingId: string;
  hotelId: string;
  rating: number;
  text: string | null;
  isHidden: boolean;
  createdAt: Date;
  editedAt: Date | null;
  // HTL-26: the hotel's replies, oldest first.
  replies: ReviewReplyView[];
}

// Swagger text for ReviewReplyView and ReviewView.
export const REVIEW_REPLY_DOC = '{ id, text, createdAt }';
export const REVIEW_VIEW_DOC = `{ id, hotelBookingId, hotelId, rating, text (null when only a rating was given), isHidden, createdAt, editedAt, replies: [${REVIEW_REPLY_DOC}] (the hotel's replies, oldest first, HTL-26) }`;

interface StoredOwnReview {
  _id: Types.ObjectId;
  hotelBookingId: Types.ObjectId;
  hotelId: Types.ObjectId;
  authorUserId: Types.ObjectId;
  rating: number;
  text?: string | null;
  moderation?: { isHidden?: boolean };
  createdAt: Date;
  editedAt?: Date | null;
  replies?: StoredReply[];
}

const toReviewView = (review: StoredOwnReview): ReviewView => ({
  id: review._id.toString(),
  hotelBookingId: review.hotelBookingId.toString(),
  hotelId: review.hotelId.toString(),
  rating: review.rating,
  text: review.text ?? null,
  isHidden: review.moderation?.isHidden ?? false,
  createdAt: review.createdAt,
  editedAt: review.editedAt ?? null,
  replies: toReplyViews(review.replies),
});

export interface HotelReviewResponse {
  id: string;
  rating: number;
  // HTL-23: null when the reviewer only gave a rating.
  text: string | null;
  // ACC-12: "Deleted user" when the reviewer's account is deactivated.
  authorName: string;
  createdAt: Date;
  editedAt: Date | null;
  // HTL-26: the hotel's replies, oldest first.
  replies: ReviewReplyView[];
  // GEN-10: true only on a hidden review shown to its reviewer or an admin.
  isHidden: boolean;
}

// Swagger text for HotelReviewResponse (the hotel page and HTL-24).
export const HOTEL_REVIEW_DOC = `{ id, rating, text (null when only a rating was given), authorName ("Deleted user" for a deactivated reviewer, ACC-12), createdAt, editedAt, replies: [${REVIEW_REPLY_DOC}] (the hotel's replies, oldest first, HTL-26), isHidden (GEN-10: true only on a hidden review shown to its reviewer or an admin) }`;

export interface HotelDetailsWithReviews extends HotelDetails {
  reviews: Paginated<HotelReviewResponse>;
}

// HTL-24: "a hotel's average rating, number of ratings and reviews (newest first, paginated)".
export interface HotelReviewsPage extends Paginated<HotelReviewResponse> {
  hotelId: string;
  avgRating: number;
  reviewCount: number;
}

interface StoredReview {
  _id: Types.ObjectId;
  authorUserId: Types.ObjectId;
  rating: number;
  text?: string | null;
  createdAt: Date;
  editedAt?: Date | null;
  replies?: StoredReply[];
  moderation?: { isHidden?: boolean };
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

// HTL-22: one reservation as the hotel's moderator sees it: the guest (name only), the dates and
// the status, with the rooms and guest count.
export interface HotelReservationRow {
  id: string;
  bookingReference: string | null;
  status: BookingStatus;
  guest: { id: string; name: string | null };
  guestCount: number;
  rooms: {
    roomId: string;
    roomNumber: string;
    roomType: string;
    adults: number;
    childAges: number[];
  }[];
  checkInDate: string;
  checkOutDate: string;
  nightCount: number;
  createdAt: Date;
  confirmedAt: Date | null;
  cancelledAt: Date | null;
}

interface StoredHotelReservation {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  bookingReference?: string | null;
  status: BookingStatus;
  guestCount: number;
  rooms: {
    roomId: Types.ObjectId;
    roomNumber: string;
    roomType: string;
    adults: number;
    childAges: number[];
  }[];
  checkInDate: string;
  checkOutDate: string;
  nightCount: number;
  createdAt: Date;
  confirmedAt?: Date | null;
  cancelledAt?: Date | null;
}

export type ViewedNightStatus = 'AVAILABLE' | 'BOOKED' | 'BLOCKED';

export interface ViewedNight {
  localDate: string;
  status: ViewedNightStatus;
  reservationReference: string | null;
  blockedReason: string | null;
}

// HTL-08: one page of rooms (rows, GEN-05), each with every night of the range.
export interface HotelAvailabilityView extends Paginated<{
  roomId: string;
  roomNumber: string;
  roomType: string;
  nights: ViewedNight[];
}> {
  hotelId: string;
  startDate: string;
  endDate: string;
  // Every type the hotel's active rooms use (M-15's type filter options).
  roomTypes: string[];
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
    // HTL-26: the reviewer hears about the hotel's reply.
    private readonly notificationsService: NotificationsService,
  ) {}

  // GEN-10 / SCHEMA §9: set by the administration module, which closes the OPEN reports on a
  // review its author deletes. Unset (no administration module), nothing to close.
  private contentRemoved: ContentRemovedHandler | null = null;

  onContentRemoved(handler: ContentRemovedHandler): void {
    this.contentRemoved = handler;
  }

  // ---------- HTL-23: the guest's own review ----------

  // "Submit one rating (1-5) and an optional review per Completed reservation, regardless of
  // the number of rooms." Only the reservation's owner (ACC-11: anyone else's is a 404), only
  // once it is Completed; the hotel comes from the reservation. The insert and the hotel's new
  // average commit together. Two parallel submissions: the unique hotelBookingId index lets one
  // through; the other is a write conflict (retried, then sees the review) or a duplicate key.
  async createReview(
    userId: string,
    bookingId: string,
    dto: CreateReviewDto,
  ): Promise<ReviewView> {
    if (!isValidObjectId(bookingId)) throw reservationNotFound();

    try {
      return await withTransaction(this.connection, async (session) => {
        const booking = await this.hotelBookingModel
          .findOne(
            { _id: bookingId, userId: new Types.ObjectId(userId) },
            { hotelId: 1, status: 1 },
            { session },
          )
          .lean<{
            _id: Types.ObjectId;
            hotelId: Types.ObjectId;
            status: BookingStatus;
          }>()
          .exec();
        if (!booking) throw reservationNotFound();
        if (booking.status !== BookingStatus.COMPLETED) {
          throw reservationNotCompleted(booking.status);
        }
        const existing = await this.reviewModel
          .exists({ hotelBookingId: booking._id })
          .session(session)
          .exec();
        if (existing) throw reviewAlreadyExists();

        const [created] = await this.reviewModel.create(
          [
            {
              hotelBookingId: booking._id,
              hotelId: booking.hotelId,
              authorUserId: new Types.ObjectId(userId),
              rating: dto.rating,
              text: dto.text ?? null,
            },
          ],
          { session },
        );
        await this.recomputeHotelRating(booking.hotelId, session);
        return toReviewView(created.toObject() as unknown as StoredOwnReview);
      });
    } catch (error) {
      if (isDuplicateKey(error)) throw reviewAlreadyExists();
      throw error;
    }
  }

  // "... and later edit ... it": the rating and/or the written review (null removes the text).
  // A review an admin hid cannot be edited (it can still be deleted), as for comments (BLG-07).
  async updateReview(
    userId: string,
    reviewId: string,
    dto: UpdateReviewDto,
  ): Promise<ReviewView> {
    const $set: Record<string, unknown> = { editedAt: new Date() };
    if (dto.rating !== undefined) $set.rating = dto.rating;
    if (dto.text !== undefined) $set.text = dto.text;

    return withTransaction(this.connection, async (session) => {
      const review = await this.findOwnReview(reviewId, userId, session);
      if (review.moderation?.isHidden) throw hiddenReviewLocked();

      const updated = await this.reviewModel
        .findOneAndUpdate(
          {
            _id: review._id,
            authorUserId: review.authorUserId,
            'moderation.isHidden': { $ne: true },
          },
          { $set },
          { session, returnDocument: 'after', runValidators: true },
        )
        .lean<StoredOwnReview>()
        .exec();
      // Deleted, or hidden by an admin, by a write that committed first.
      if (!updated) throw reviewNotFound();

      await this.recomputeHotelRating(updated.hotelId, session);
      return toReviewView(updated);
    });
  }

  // "... or delete it": a hard delete, also of a hidden review; the hotel's average and the
  // review's OPEN reports (SCHEMA §9) are updated in the same transaction.
  async deleteReview(userId: string, reviewId: string): Promise<void> {
    await withTransaction(this.connection, async (session) => {
      const review = await this.findOwnReview(reviewId, userId, session);
      const deleted = await this.reviewModel
        .deleteOne(
          { _id: review._id, authorUserId: review.authorUserId },
          { session },
        )
        .exec();
      // Already deleted by a parallel request.
      if (deleted.deletedCount === 0) throw reviewNotFound();

      await this.contentRemoved?.(
        [{ type: 'REVIEW', ids: [review._id] }],
        session,
      );
      await this.recomputeHotelRating(review.hotelId, session);
    });
  }

  // The reservation's review for its details page (GET /api/hotel-bookings/:id), hidden or not
  // (the owner and admins may see a hidden review, GEN-10). The caller has checked access.
  async findReviewForBooking(
    bookingId: Types.ObjectId | string,
  ): Promise<ReviewView | null> {
    const review = await this.reviewModel
      .findOne({ hotelBookingId: new Types.ObjectId(bookingId) })
      .lean<StoredOwnReview>()
      .exec();
    return review ? toReviewView(review) : null;
  }

  // The caller's review. Unknown, malformed, or someone else's hidden review → 404 (only its
  // author and admins can see it); someone else's visible review → 403.
  private async findOwnReview(
    reviewId: string,
    userId: string,
    session: ClientSession,
  ): Promise<StoredOwnReview> {
    if (!isValidObjectId(reviewId)) throw reviewNotFound();
    const review = await this.reviewModel
      .findById(reviewId, null, { session })
      .lean<StoredOwnReview>()
      .exec();
    if (!review) throw reviewNotFound();
    if (review.authorUserId.toString() !== userId) {
      throw review.moderation?.isHidden ? reviewNotFound() : reviewForbidden();
    }
    return review;
  }

  // ---------- HTL-26: the hotel replies to a review ----------

  // HTL-26: "allow a hotel moderator to reply to a review". Only a moderator of the review's
  // hotel, while that hotel is active (HotelsService.assertManagedHotel: another hotel -> 403,
  // their deactivated hotel -> 404). An unknown, malformed or hidden review is a 404 (a hidden
  // review is not public, GEN-10). Each POST adds one reply to the review's thread, oldest
  // first; the append is one conditional update (still visible, below the cap), so parallel
  // replies never exceed MAX_REPLIES_PER_REVIEW. Replies don't change the rating (HTL-23). The
  // reviewer then gets an in-app REVIEW_REPLIED notification (best effort).
  async replyToReview(
    moderatorUserId: string,
    reviewId: string,
    dto: CreateReviewReplyDto,
    now = new Date(),
  ): Promise<CreatedReviewReplyView> {
    if (!isValidObjectId(reviewId)) throw reviewNotFound();
    const review = await this.reviewModel
      .findById(reviewId)
      .select({
        hotelId: 1,
        authorUserId: 1,
        'moderation.isHidden': 1,
        'replies._id': 1,
      })
      .lean<{
        _id: Types.ObjectId;
        hotelId: Types.ObjectId;
        authorUserId: Types.ObjectId;
        moderation?: { isHidden?: boolean };
        replies?: { _id: Types.ObjectId }[];
      }>()
      .exec();
    if (!review || review.moderation?.isHidden) throw reviewNotFound();
    await this.hotelsService.assertManagedHotel(
      review.hotelId.toString(),
      moderatorUserId,
    );
    if ((review.replies?.length ?? 0) >= MAX_REPLIES_PER_REVIEW) {
      throw replyLimitReached();
    }

    const reply = {
      _id: new Types.ObjectId(),
      moderatorUserId: new Types.ObjectId(moderatorUserId),
      text: dto.text,
      createdAt: now,
    };
    const appended = await this.reviewModel
      .updateOne(
        {
          _id: review._id,
          'moderation.isHidden': { $ne: true },
          // Fewer than MAX_REPLIES_PER_REVIEW replies: the last allowed slot is still free.
          [`replies.${MAX_REPLIES_PER_REVIEW - 1}`]: { $exists: false },
        },
        { $push: { replies: reply } },
        { runValidators: true },
      )
      .exec();
    if (appended.matchedCount !== 1) {
      // Deleted or hidden meanwhile, or a parallel reply took the last slot.
      const current = await this.reviewModel
        .findById(review._id)
        .select({ 'moderation.isHidden': 1 })
        .lean<{ moderation?: { isHidden?: boolean } }>()
        .exec();
      throw !current || current.moderation?.isHidden
        ? reviewNotFound()
        : replyLimitReached();
    }

    await this.notifyReplied(review.authorUserId, review.hotelId, review._id);
    return {
      id: reply._id.toString(),
      reviewId: review._id.toString(),
      hotelId: review.hotelId.toString(),
      text: reply.text,
      createdAt: reply.createdAt,
    };
  }

  // HTL-26: "<hotel> replied to your review", in-app only. Best effort: a failure is logged and
  // never undoes the reply.
  private async notifyReplied(
    authorUserId: Types.ObjectId,
    hotelId: Types.ObjectId,
    reviewId: Types.ObjectId,
  ): Promise<void> {
    try {
      const hotelName =
        (await this.hotelsService.findNamesByIds([hotelId.toString()])).get(
          hotelId.toString(),
        ) ?? 'The hotel';
      await this.notificationsService.notify(authorUserId, {
        type: NotificationType.REVIEW_REPLIED,
        title: `${hotelName} replied to your review`,
        message: `${hotelName} replied to your review. Open the hotel page to read it.`,
        // The hotel whose page shows the reply (the payload names providers this way).
        payload: {
          providerType: ProviderType.HOTEL,
          providerId: hotelId.toString(),
        },
      });
    } catch (error) {
      this.logger.error(
        `Review ${reviewId.toString()} got a reply, but its notification failed`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  // GEN-09 / GEN-10: moderation entry points for the administration module.
  async findReviewForModeration(id: string): Promise<ModerationTarget | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const review = await this.reviewModel
      .findById(id, {
        authorUserId: 1,
        rating: 1,
        text: 1,
        'moderation.isHidden': 1,
      })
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
      // HTL-23: a rating-only review has no text to quote.
      excerpt: review.text ?? `Rating ${review.rating}/${MAX_REVIEW_RATING}`,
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
    viewer?: Viewer,
  ): Promise<HotelDetailsWithReviews> {
    const { checkInDate, checkOutDate, page, limit, roomsPage, roomsLimit } =
      query;
    const stay =
      checkInDate && checkOutDate ? { checkInDate, checkOutDate } : undefined;

    // page / limit page the reviews; roomsPage / roomsLimit the available rooms (GEN-05).
    const hotel = await this.hotelsService.getDetails(id, stay, {
      page: roomsPage,
      limit: roomsLimit,
    });
    const reviews = await this.listVisibleReviews(id, page, limit, viewer);

    return { ...hotel, reviews };
  }

  // HTL-24: "view a hotel's average rating, number of ratings and reviews (newest first,
  // paginated)". Public. The rating and count are the hotel's stored stats, recomputed with
  // every review write (HTL-23; hidden reviews excluded), and the reviews are the visible ones,
  // so for guests and other users total equals reviewCount (GEN-10: an admin also gets the
  // hidden reviews, a reviewer their own, so their total can be higher). An unknown, malformed
  // or deactivated hotel is a 404, as on the hotel page (ACC-15). HTL-26: `unanswered` keeps only
  // the reviews without a reply (total counts those; the rating and count stay the hotel's).
  async listHotelReviews(
    id: string,
    {
      page,
      limit,
      unanswered,
    }: { page: number; limit: number; unanswered?: boolean },
    viewer?: Viewer,
  ): Promise<HotelReviewsPage> {
    const hotel = (await this.hotelsService.findActiveSummariesByIds([id])).get(
      id,
    );
    if (!hotel) throw hotelNotFound();

    const reviews = await this.listVisibleReviews(
      id,
      page,
      limit,
      viewer,
      unanswered,
    );
    return {
      hotelId: hotel.id,
      avgRating: hotel.avgRating,
      reviewCount: hotel.reviewCount,
      ...reviews,
    };
  }

  // HTL-08: HELD nights show as BOOKED; their reference is null until payment confirms. One
  // page of rooms (rows) at a time (GEN-05), each with every night of the range.
  async viewAvailability(
    hotelId: string,
    moderatorUserId: string,
    { startDate, endDate, page, limit, roomType }: GetAvailabilityQueryDto,
  ): Promise<HotelAvailabilityView> {
    const { rooms, total, roomTypes } = await this.hotelsService.listRoomNights(
      hotelId,
      moderatorUserId,
      startDate,
      endDate,
      { page, limit },
      roomType,
    );

    const bookingIds = rooms.flatMap((room) =>
      room.nights.flatMap((night) =>
        night.bookingId ? [night.bookingId] : [],
      ),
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
      page,
      limit,
      total,
      roomTypes,
      items: rooms.map((room) => ({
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

  // GEN-10: hidden reviews are left out, except for admins (all of them) and their own reviewer.
  private async listVisibleReviews(
    hotelId: string,
    page: number,
    limit: number,
    viewer?: Viewer,
    unanswered = false,
  ): Promise<Paginated<HotelReviewResponse>> {
    const filter = {
      hotelId,
      ...hiddenItemsFilter(viewer, 'authorUserId'),
      // No first reply: covers both an empty and a missing `replies` array.
      ...(unanswered && { 'replies.0': { $exists: false } }),
    };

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
          'replies._id': 1,
          'replies.text': 1,
          'replies.createdAt': 1,
          'moderation.isHidden': 1,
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
        replies: toReplyViews(row.replies),
        isHidden: row.moderation?.isHidden ?? false,
      })),
      page,
      limit,
      total,
    };
  }

  // HTL-22: "view reservations for their hotel (guest, dates, status)". ACC-11: only the
  // moderator's own, active hotel. Only booked reservations (Confirmed, Completed, Cancelled),
  // optionally one status, stays overlapping [from, to] (a stay overlaps when one of its
  // nights, check-in up to the night before check-out, is in the range) and one check-in date
  // (the arrivals of that day); soonest check-in first.
  // The guest is shown by name only (never the email); a deactivated guest keeps their name, as
  // the stay is real.
  async listForHotel(
    hotelId: string,
    moderatorUserId: string,
    {
      status,
      from,
      to,
      checkInDate,
      reference,
      page,
      limit,
    }: ListHotelReservationsQueryDto,
  ): Promise<Paginated<HotelReservationRow>> {
    await this.hotelsService.assertManagedHotel(hotelId, moderatorUserId);

    // `checkInDate` and `to` both bound the check-in, so they share one condition.
    const checkIn = {
      ...(checkInDate && { $eq: checkInDate }),
      ...(to && { $lte: to }),
    };
    const query: QueryFilter<HotelBooking> = {
      hotelId: new Types.ObjectId(hotelId),
      status: status ?? { $in: [...MODERATOR_VISIBLE_STATUSES] },
      ...(Object.keys(checkIn).length > 0 && { checkInDate: checkIn }),
      ...(from && { checkOutDate: { $gt: from } }),
      ...(reference && { bookingReference: reference }),
    };

    const [rows, total] = await Promise.all([
      this.hotelBookingModel
        .find(query)
        .sort({ checkInDate: 1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .select({
          userId: 1,
          bookingReference: 1,
          status: 1,
          guestCount: 1,
          'rooms.roomId': 1,
          'rooms.roomNumber': 1,
          'rooms.roomType': 1,
          'rooms.adults': 1,
          'rooms.childAges': 1,
          checkInDate: 1,
          checkOutDate: 1,
          nightCount: 1,
          createdAt: 1,
          confirmedAt: 1,
          cancelledAt: 1,
        })
        .lean<StoredHotelReservation[]>()
        .exec(),
      this.hotelBookingModel.countDocuments(query).exec(),
    ]);

    const guests = await this.usersService.findPublicAuthorsByIds(
      rows.map((row) => row.userId.toString()),
    );
    return {
      items: rows.map((row) => ({
        id: row._id.toString(),
        bookingReference: row.bookingReference ?? null,
        status: row.status,
        guest: {
          id: row.userId.toString(),
          name: guests.get(row.userId.toString())?.name ?? null,
        },
        guestCount: row.guestCount,
        rooms: row.rooms.map((room) => ({
          roomId: room.roomId.toString(),
          roomNumber: room.roomNumber,
          roomType: room.roomType,
          adults: room.adults,
          childAges: [...room.childAges],
        })),
        checkInDate: row.checkInDate,
        checkOutDate: row.checkOutDate,
        nightCount: row.nightCount,
        createdAt: row.createdAt,
        confirmedAt: row.confirmedAt ?? null,
        cancelledAt: row.cancelledAt ?? null,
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

  // BON-01: bookings and revenue per hotel over a period, counted by the database (no booking
  // is loaded): `byHotel` per hotel, `totals` over every matching reservation. Revenue is what
  // was paid and kept (keptRevenueExpr); the period dates a booking by when it was paid, else
  // when it was made (periodMatch).
  async getAnalytics(filter: BookingAnalyticsFilter): Promise<{
    byHotel: Map<string, BookingAnalyticsCounts>;
    totals: BookingAnalyticsCounts;
  }> {
    const match: Record<string, unknown> = { ...periodMatch(filter) };
    if (filter.status) match.status = filter.status;
    if (filter.providerId) {
      if (!isValidObjectId(filter.providerId)) {
        return { byHotel: new Map(), totals: emptyCounts() };
      }
      match.hotelId = new Types.ObjectId(filter.providerId);
    }

    const [result] = await this.hotelBookingModel
      .aggregate<{
        byHotel: (BookingAnalyticsCounts & { _id: Types.ObjectId })[];
        totals: BookingAnalyticsCounts[];
      }>([
        { $match: match },
        { $addFields: { revenueMinor: keptRevenueExpr } },
        {
          $facet: {
            byHotel: [
              {
                $group: {
                  _id: '$hotelId',
                  ...countersGroup('$status', '$revenueMinor'),
                },
              },
            ],
            totals: [
              {
                $group: {
                  _id: null,
                  ...countersGroup('$status', '$revenueMinor'),
                },
              },
            ],
          },
        },
      ])
      .exec();

    const strip = ({
      totalBookings,
      paidBookings,
      cancelledBookings,
      pendingBookings,
      revenueMinor,
    }: BookingAnalyticsCounts): BookingAnalyticsCounts => ({
      totalBookings,
      paidBookings,
      cancelledBookings,
      pendingBookings,
      revenueMinor,
    });
    return {
      byHotel: new Map(
        result.byHotel.map((row) => [row._id.toString(), strip(row)]),
      ),
      totals: result.totals[0] ? strip(result.totals[0]) : emptyCounts(),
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

  // ITN-27: the caller's own reservations among `ids`, for an itinerary to link and show. Read
  // only; anyone else's is simply not returned (ACC-11), nor are unknown or malformed ids. A
  // reservation belongs on its check-in date.
  async findForItinerary(
    userId: string,
    ids: string[],
  ): Promise<LinkableBooking[]> {
    const validIds = [...new Set(ids)].filter((id) => isValidObjectId(id));
    if (validIds.length === 0 || !isValidObjectId(userId)) return [];

    const rows = await this.hotelBookingModel
      .find({ _id: { $in: validIds }, userId })
      .select({
        hotelId: 1,
        status: 1,
        bookingReference: 1,
        checkInDate: 1,
        'priceSnapshot.totalMinor': 1,
        'priceSnapshot.currency': 1,
        refundDueMinor: 1,
      })
      .lean<
        {
          _id: Types.ObjectId;
          hotelId: Types.ObjectId;
          status: BookingStatus;
          bookingReference: string | null;
          checkInDate: string;
          priceSnapshot: { totalMinor: number; currency: string };
          refundDueMinor?: number | null;
        }[]
      >()
      .exec();
    if (rows.length === 0) return [];

    const names = await this.hotelsService.findNamesByIds(
      rows.map((row) => row.hotelId.toString()),
    );
    return rows.map((row) => ({
      id: row._id.toString(),
      status: row.status,
      bookingReference: row.bookingReference ?? null,
      date: row.checkInDate,
      label: names.get(row.hotelId.toString()) ?? 'Hotel',
      totalMinor: row.priceSnapshot.totalMinor,
      refundDueMinor: row.refundDueMinor ?? null,
      currency: row.priceSnapshot.currency,
    }));
  }
}
