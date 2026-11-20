import {
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, isValidObjectId } from 'mongoose';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { HotelsService } from '../hotels/hotels.service';
import type { HotelSummary } from '../hotels/hotels.service';
import { PublicItinerariesService } from '../itineraries/public-itineraries.service';
import type { PublicItinerarySummary } from '../itineraries/public-itineraries.service';
import { FavouriteTargetType } from './favourites.enums';
import { Favourite } from './schemas/favourite.schema';

const MONGO_DUPLICATE_KEY = 11000;

export interface FavouriteView {
  targetType: FavouriteTargetType;
  targetId: string;
  addedAt: Date;
}

// BON-02: item is null when the target is no longer available (hotel deactivated, itinerary
// private, hidden or by a deactivated author); the user can still remove the entry.
export interface FavouriteListItem extends FavouriteView {
  item: HotelSummary | PublicItinerarySummary | null;
}

const targetNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Hotel or itinerary not found',
  });

const isDuplicateKey = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: number }).code === MONGO_DUPLICATE_KEY;

// BON-02. Owns the favourites collection; hotels and itineraries are read through their
// owners' exported services.
@Injectable()
export class FavouritesService {
  constructor(
    @InjectModel(Favourite.name)
    private readonly favouriteModel: Model<Favourite>,
    private readonly hotelsService: HotelsService,
    private readonly publicItinerariesService: PublicItinerariesService,
  ) {}

  // Idempotent: saving something already saved returns the existing favourite unchanged.
  async add(
    userId: string,
    targetType: FavouriteTargetType,
    targetId: string,
  ): Promise<FavouriteView> {
    const target = (await this.findAvailable(targetType, [targetId])).get(
      targetId,
    );
    if (!target) throw targetNotFound();

    const key = {
      userId: new Types.ObjectId(userId),
      targetType,
      targetId: new Types.ObjectId(targetId),
    };
    const find = () =>
      this.favouriteModel.findOne(key).lean<{ createdAt: Date }>().exec();
    let saved = await find();
    if (!saved) {
      try {
        await this.favouriteModel.create(key);
      } catch (error) {
        // A parallel request saved it first: nothing more to write.
        if (!isDuplicateKey(error)) throw error;
      }
      saved = await find();
    }
    return { targetType, targetId, addedAt: saved!.createdAt };
  }

  // Idempotent: removing something that is not saved changes nothing.
  async remove(
    userId: string,
    targetType: FavouriteTargetType,
    targetId: string,
  ): Promise<void> {
    if (!isValidObjectId(targetId)) return;
    await this.favouriteModel
      .deleteOne({
        userId: new Types.ObjectId(userId),
        targetType,
        targetId: new Types.ObjectId(targetId),
      })
      .exec();
  }

  // Newest first. Paging is over the saved entries, so entries whose target is gone stay in
  // place with item null.
  async list(
    userId: string,
    {
      type,
      page,
      limit,
    }: { type?: FavouriteTargetType; page: number; limit: number },
  ): Promise<Paginated<FavouriteListItem>> {
    const filter: Record<string, unknown> = {
      userId: new Types.ObjectId(userId),
    };
    if (type !== undefined) filter.targetType = type;

    const [rows, total] = await Promise.all([
      this.favouriteModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<
          {
            targetType: FavouriteTargetType;
            targetId: Types.ObjectId;
            createdAt: Date;
          }[]
        >()
        .exec(),
      this.favouriteModel.countDocuments(filter).exec(),
    ]);

    const idsOf = (wanted: FavouriteTargetType) =>
      rows
        .filter((row) => row.targetType === wanted)
        .map((row) => row.targetId.toString());
    const [hotels, itineraries] = await Promise.all([
      this.findAvailable(FavouriteTargetType.HOTEL, idsOf(FavouriteTargetType.HOTEL)),
      this.findAvailable(
        FavouriteTargetType.ITINERARY,
        idsOf(FavouriteTargetType.ITINERARY),
      ),
    ]);

    return {
      items: rows.map((row) => {
        const targetId = row.targetId.toString();
        const available =
          row.targetType === FavouriteTargetType.HOTEL ? hotels : itineraries;
        return {
          targetType: row.targetType,
          targetId,
          addedAt: row.createdAt,
          item: available.get(targetId) ?? null,
        };
      }),
      page,
      limit,
      total,
    };
  }

  private async findAvailable(
    targetType: FavouriteTargetType,
    ids: string[],
  ): Promise<Map<string, HotelSummary | PublicItinerarySummary>> {
    if (ids.length === 0) return new Map();
    return targetType === FavouriteTargetType.HOTEL
      ? this.hotelsService.findActiveSummariesByIds(ids)
      : this.publicItinerariesService.findPublicSummariesByIds(ids);
  }
}
