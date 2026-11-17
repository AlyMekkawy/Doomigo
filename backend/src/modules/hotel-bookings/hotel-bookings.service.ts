import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  ClientSession,
  Model,
  QueryFilter,
  Types,
  isValidObjectId,
} from 'mongoose';

import type { LinkableBooking } from '../../common/booking/linkable-booking';
import type { Paginated } from '../../common/dto/pagination-query.dto';
import { BookingStatus } from '../../common/enums/shared.enums';
import type {
  ModerationDeleteResult,
  ModerationHideInput,
  ModerationTarget,
} from '../../common/moderation/moderation-target';
import { AvailabilityStatus } from '../hotels/hotels.enums';
import { HotelsService, roomHasBeenReserved } from '../hotels/hotels.service';
import type { HotelDetails } from '../hotels/hotels.service';
import { AccountStatus } from '../users/users.enums';
import { DELETED_USER_NAME, UsersService } from '../users/users.service';
import { GetAvailabilityQueryDto } from './dto/get-availability-query.dto';
import { GetHotelDetailsQueryDto } from './dto/get-hotel-details-query.dto';
import {
  ListHotelReservationsQueryDto,
  MODERATOR_VISIBLE_STATUSES,
} from './dto/list-hotel-reservations-query.dto';
import { HotelBooking } from './schemas/hotel-booking.schema';
import { Review } from './schemas/review.schema';

export interface HotelReviewResponse {
  id: string;
  rating: number;
  text: string;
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
  text: string;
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
  constructor(
    @InjectModel(HotelBooking.name)
    private readonly hotelBookingModel: Model<HotelBooking>,
    @InjectModel(Review.name) private readonly reviewModel: Model<Review>,
    private readonly hotelsService: HotelsService,
    private readonly usersService: UsersService,
  ) {}

  // GEN-09 / GEN-10: moderation entry points for the administration module.
  async findReviewForModeration(id: string): Promise<ModerationTarget | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const review = await this.reviewModel
      .findById(id, { authorUserId: 1, text: 1, 'moderation.isHidden': 1 })
      .lean<{
        _id: Types.ObjectId;
        authorUserId: Types.ObjectId;
        text: string;
        moderation?: { isHidden?: boolean };
      }>()
      .exec();
    if (!review) return null;
    const isHidden = review.moderation?.isHidden ?? false;
    return {
      id: review._id,
      ownerId: review.authorUserId,
      excerpt: review.text,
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
        text: row.text,
        authorName: authorName(row.authorUserId.toString()),
        createdAt: row.createdAt,
        editedAt: row.editedAt ?? null,
      })),
      page,
      limit,
      total,
    };
  }

  // HTL-22: "view reservations for their hotel (guest, dates, status)". ACC-11: only the
  // moderator's own, active hotel. Only booked reservations (Confirmed, Completed, Cancelled),
  // optionally one status and stays overlapping [from, to] (a stay overlaps when one of its
  // nights, check-in up to the night before check-out, is in the range); soonest check-in first.
  // The guest is shown by name only (never the email); a deactivated guest keeps their name, as
  // the stay is real.
  async listForHotel(
    hotelId: string,
    moderatorUserId: string,
    { status, from, to, page, limit }: ListHotelReservationsQueryDto,
  ): Promise<Paginated<HotelReservationRow>> {
    await this.hotelsService.assertManagedHotel(hotelId, moderatorUserId);

    const query: QueryFilter<HotelBooking> = {
      hotelId: new Types.ObjectId(hotelId),
      status: status ?? { $in: [...MODERATOR_VISIBLE_STATUSES] },
      ...(to && { checkInDate: { $lte: to } }),
      ...(from && { checkOutDate: { $gt: from } }),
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
