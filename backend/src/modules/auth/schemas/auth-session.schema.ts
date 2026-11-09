import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { baseToJSON } from '../../../common/schemas/schema.transforms';
import { integerValidator } from '../../../common/schemas/schema.validators';

// One document per logged-in device. A session is live while revokedAt is null
// and expiresAt is in the future; expiresAt slides on every authenticated request.
@Schema({ timestamps: true, collection: 'auth_sessions', toJSON: baseToJSON })
export class AuthSession {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  // SHA-256 of the refresh token. The raw token exists only in the client's cookie.
  @Prop({ type: String, required: true })
  refreshTokenHash: string;

  // User.tokenVersion when the session was created; a later bump invalidates the session.
  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  tokenVersion: number;

  @Prop({ type: Date, required: true })
  lastActivityAt: Date;

  @Prop({ type: Date, required: true })
  expiresAt: Date;

  @Prop({ type: Date, default: null })
  revokedAt: Date | null;
}

export type AuthSessionDocument = HydratedDocument<AuthSession>;
export const AuthSessionSchema = SchemaFactory.createForClass(AuthSession);

AuthSessionSchema.index({ refreshTokenHash: 1 }, { unique: true });
AuthSessionSchema.index({ userId: 1 });
// TTL: MongoDB deletes sessions once they are past expiresAt (revocation also sets it to now).
AuthSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
