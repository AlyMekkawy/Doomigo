import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter, Types } from 'mongoose';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { BookingStatus } from '../../common/enums/shared.enums';
import { HotelsService, roomHasBeenReserved } from '../hotels/hotels.service';
import type { HotelDetails } from '../hotels/hotels.service';
import { UsersService } from '../users/users.service';
import { GetHotelDetailsQueryDto } from './dto/get-hotel-details-query.dto';
import { HotelBooking } from './schemas/hotel-booking.schema';
import { Review } from './schemas/review.schema';

export interface HotelReviewResponse {
  id: string;
  rating: number;
  text: string;
  authorName: string | null;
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

@Injectable()
export class HotelBookingsService {
  constructor(
    @InjectModel(HotelBooking.name)
    private readonly hotelBookingModel: Model<HotelBooking>,
    @InjectModel(Review.name) private readonly reviewModel: Model<Review>,
    private readonly hotelsService: HotelsService,
    private readonly usersService: UsersService,
  ) {}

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

    const authors = await this.usersService.findSummariesByIds(
      rows.map((row) => row.authorUserId.toString()),
    );

    return {
      items: rows.map((row) => ({
        id: row._id.toString(),
        rating: row.rating,
        text: row.text,
        authorName: authors.get(row.authorUserId.toString())?.name ?? null,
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
