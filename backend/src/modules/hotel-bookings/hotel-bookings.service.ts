import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter, Types } from 'mongoose';

import { bookingTransition } from '../../common/booking/booking-lifecycle';
import type { Paginated } from '../../common/dto/pagination-query.dto';
import { BookingStatus } from '../../common/enums/shared.enums';
import { utcToLocalDateTime } from '../flights/utils/flight-time.util';
import { AvailabilityStatus } from '../hotels/hotels.enums';
import { HotelsService, roomHasBeenReserved } from '../hotels/hotels.service';
import type { HotelDetails } from '../hotels/hotels.service';
import { AccountStatus } from '../users/users.enums';
import { DELETED_USER_NAME, UsersService } from '../users/users.service';
import { GetAvailabilityQueryDto } from './dto/get-availability-query.dto';
import { GetHotelDetailsQueryDto } from './dto/get-hotel-details-query.dto';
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

const MAX_UTC_OFFSET_MS = 14 * 3_600_000;

// GEN-11: what the completion sweep reads of a Confirmed reservation.
interface StoredStay {
  _id: Types.ObjectId;
  hotelId: Types.ObjectId;
  checkOutDate: string;
  policySnapshot: { checkOutTime: string; timeZone: string } | null;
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

  // GEN-11, SCHEMA §7.1: Confirmed -> Completed once the stay has ended, i.e. the hotel's local
  // time is past checkOutDate at checkOutTime (from the booking's policy snapshot, else the
  // hotel's current values). The REVIEW_ELIGIBLE notification belongs to HTL-23.
  async completeFinishedStays(
    now = new Date(),
  ): Promise<{ completed: number }> {
    // No time zone is more than 14 hours ahead of UTC, so a stay checking out after this UTC
    // date cannot have ended anywhere yet.
    const latestCheckOut = new Date(now.getTime() + MAX_UTC_OFFSET_MS)
      .toISOString()
      .slice(0, 10);
    const candidates = await this.hotelBookingModel
      .find({
        status: BookingStatus.CONFIRMED,
        checkOutDate: { $lte: latestCheckOut },
      })
      .select({ hotelId: 1, checkOutDate: 1, policySnapshot: 1 })
      .lean<StoredStay[]>()
      .exec();
    if (candidates.length === 0) return { completed: 0 };

    const missing = candidates
      .filter((stay) => !stay.policySnapshot)
      .map((stay) => stay.hotelId);
    const hotelRules =
      missing.length > 0
        ? await this.hotelsService.findCheckOutRules(missing)
        : new Map<string, { checkOutTime: string; timeZone: string }>();

    const ended = candidates.filter((stay) => {
      const rule =
        stay.policySnapshot ?? hotelRules.get(stay.hotelId.toString());
      if (!rule) return false;
      // Both sides are local wall-clock times in the hotel's zone (YYYY-MM-DDTHH:mm).
      return (
        utcToLocalDateTime(now, rule.timeZone) >=
        `${stay.checkOutDate}T${rule.checkOutTime}`
      );
    });
    if (ended.length === 0) return { completed: 0 };

    const { filter, set } = bookingTransition(
      BookingStatus.CONFIRMED,
      BookingStatus.COMPLETED,
    );
    const result = await this.hotelBookingModel
      .updateMany(
        { _id: { $in: ended.map((stay) => stay._id) }, ...filter },
        { $set: { ...set, completedAt: now } },
      )
      .exec();
    return { completed: result.modifiedCount };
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
}
