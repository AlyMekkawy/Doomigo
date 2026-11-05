import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter, Types } from 'mongoose';

import { BookingStatus } from '../../common/enums/shared.enums';
import { HotelBooking } from './schemas/hotel-booking.schema';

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
  ) {}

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
