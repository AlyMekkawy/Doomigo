import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import { Visibility } from './itineraries.enums';
import { Itinerary, ItineraryDocument } from './schemas/itinerary.schema';

@Injectable()
export class ItinerariesService {
  constructor(
    @InjectModel(Itinerary.name)
    private readonly itineraryModel: Model<ItineraryDocument>,
  ) {}

  // BLG-13: a PUBLIC itinerary can be attached by anyone; a PRIVATE one only by its owner.
  async isAttachableBy(itineraryId: string, userId: string): Promise<boolean> {
    const found = await this.itineraryModel
      .exists({
        _id: itineraryId,
        $or: [{ visibility: Visibility.PUBLIC }, { ownerUserId: userId }],
      })
      .exec();
    return found !== null;
  }

  // BLG-13: what the public post page shows; private or missing itineraries give null.
  async findPublicSummary(
    itineraryId: string,
  ): Promise<{ id: string; title: string } | null> {
    const found = await this.itineraryModel
      .findOne({ _id: itineraryId, visibility: Visibility.PUBLIC })
      .select({ title: 1 })
      .lean<{ _id: Types.ObjectId; title: string }>()
      .exec();
    return found ? { id: found._id.toString(), title: found.title } : null;
  }
}
