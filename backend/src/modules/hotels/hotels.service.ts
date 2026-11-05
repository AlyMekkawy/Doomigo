import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, isValidObjectId } from 'mongoose';

import { Hotel } from './schemas/hotel.schema';

@Injectable()
export class HotelsService {
  constructor(
    @InjectModel(Hotel.name) private readonly hotelModel: Model<Hotel>,
  ) {}

  // ACC-17: hotel display names by id (active or not), for admin listings.
  async findNamesByIds(ids: string[]): Promise<Map<string, string>> {
    const validIds = [...new Set(ids)].filter((id) => isValidObjectId(id));
    if (validIds.length === 0) return new Map();

    const hotels = await this.hotelModel
      .find({ _id: { $in: validIds } })
      .select({ name: 1 })
      .lean<{ _id: Types.ObjectId; name: string }[]>()
      .exec();
    return new Map(hotels.map((hotel) => [hotel._id.toString(), hotel.name]));
  }
}
