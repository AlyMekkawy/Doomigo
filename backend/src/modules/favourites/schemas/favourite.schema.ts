import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { baseToJSON } from '../../../common/schemas/schema.transforms';
import { FavouriteTargetType } from '../favourites.enums';

// BON-02. targetId points at a hotel or a public itinerary, depending on targetType.
// SERVICE-RULE: adding is idempotent (one favourite per user and target); the target must be
// an active hotel or a public, not hidden itinerary when it is added, but an entry stays in the
// list if the target later becomes unavailable, until the user removes it.
@Schema({ timestamps: true, collection: 'favourites', toJSON: baseToJSON })
export class Favourite {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(FavouriteTargetType), required: true })
  targetType: FavouriteTargetType;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  targetId: Types.ObjectId;

  // Set by timestamps.
  createdAt: Date;
}

export type FavouriteDocument = HydratedDocument<Favourite>;
export const FavouriteSchema = SchemaFactory.createForClass(Favourite);

FavouriteSchema.index({ userId: 1, targetType: 1, targetId: 1 }, { unique: true });
FavouriteSchema.index({ userId: 1, createdAt: -1 });
