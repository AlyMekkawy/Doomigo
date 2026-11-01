import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';

// SERVICE-RULE: every public read must filter on 'moderation.isHidden': false. Owners and admins can still see hidden items.
@Schema({ _id: false })
export class Moderation {
  @Prop({ type: Boolean, default: false })
  isHidden: boolean;

  @Prop({ type: Date, default: null })
  hiddenAt: Date | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', default: null })
  hiddenBy: Types.ObjectId | null;

  @Prop({ type: String, default: null })
  reason: string | null;
}

export const ModerationSchema = SchemaFactory.createForClass(Moderation);
