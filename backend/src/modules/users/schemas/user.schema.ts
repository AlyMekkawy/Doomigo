import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { Role } from '../../../common/enums/shared.enums';
import { baseToJSON } from '../../../common/schemas/schema.transforms';
import {
  CURRENCY_REGEX,
  E164_PHONE_REGEX,
  integerValidator,
} from '../../../common/schemas/schema.validators';
import { MAX_USER_NAME_LENGTH } from '../../../config/business.constants';
import { AccountStatus, ProviderType } from '../users.enums';

// SERVICE-RULE: providerId must exist in airlines or hotels, matching providerType.
// SERVICE-RULE: enforce moderator ownership by comparing the resource's provider id with moderatorAssignment.providerId.
@Schema({ _id: false })
export class ModeratorAssignment {
  @Prop({ type: String, enum: Object.values(ProviderType), required: true })
  providerType: ProviderType;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  providerId: Types.ObjectId;

  @Prop({ type: Date, required: true })
  assignedAt: Date;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  assignedBy: Types.ObjectId;
}

export const ModeratorAssignmentSchema =
  SchemaFactory.createForClass(ModeratorAssignment);

@Schema({ _id: false })
export class UserProfile {
  @Prop({ type: String, match: E164_PHONE_REGEX })
  phone?: string;

  @Prop({ type: String, ref: 'Country' })
  country?: string;

  @Prop({ type: String })
  bio?: string;
}

export const UserProfileSchema = SchemaFactory.createForClass(UserProfile);

@Schema({ _id: false })
export class UserPreferences {
  @Prop({ type: String, match: CURRENCY_REGEX })
  displayCurrency?: string;
}

export const UserPreferencesSchema =
  SchemaFactory.createForClass(UserPreferences);

// ACC-01: terms-and-privacy consent captured at registration.
// SERVICE-RULE: revoking consent sets revokedAt and soft-deletes the account
// (status DEACTIVATED, deactivatedAt set, tokenVersion incremented).
@Schema({ _id: false })
export class TermsConsent {
  @Prop({ type: Date, required: true })
  acceptedAt: Date;

  @Prop({ type: Date, default: null })
  revokedAt: Date | null;
}

export const TermsConsentSchema = SchemaFactory.createForClass(TermsConsent);

// ACC-02: the pending verification link. Only the SHA-256 hash of the emailed token is
// stored, like refresh tokens; a new link replaces the old one.
@Schema({ _id: false })
export class EmailVerification {
  @Prop({ type: String, required: true })
  tokenHash: string;

  @Prop({ type: Date, required: true })
  expiresAt: Date;

  @Prop({ type: Date, required: true })
  sentAt: Date;
}

export const EmailVerificationSchema =
  SchemaFactory.createForClass(EmailVerification);

// ACC-07: the pending forgotten-password link. Only the SHA-256 hash of the emailed token is
// stored; a newer request overwrites it, and using it (or any password change) clears it.
@Schema({ _id: false })
export class PasswordReset {
  @Prop({ type: String, required: true })
  tokenHash: string;

  @Prop({ type: Date, required: true })
  expiresAt: Date;

  @Prop({ type: Date, required: true })
  sentAt: Date;
}

export const PasswordResetSchema = SchemaFactory.createForClass(PasswordReset);

// SERVICE-RULE: ADMIN accounts come only from the seed script; registration DTOs never accept role.
// SERVICE-RULE: deactivation sets deactivatedAt, increments tokenVersion and keeps the email reserved.
// SERVICE-RULE: follow the auth contract in SCHEMA.md §2.1 for login lockout, tokenVersion and the status check on every request.
// minimize: false keeps the {} defaults of profile and preferences.
@Schema({
  timestamps: true,
  collection: 'users',
  toJSON: baseToJSON,
  minimize: false,
})
export class User {
  @Prop({
    type: String,
    required: true,
    trim: true,
    minlength: 1,
    maxlength: MAX_USER_NAME_LENGTH,
  })
  name: string;

  @Prop({ type: String, required: true, trim: true, lowercase: true })
  email: string;

  @Prop({ type: String, required: true, select: false })
  passwordHash: string;

  @Prop({
    type: String,
    enum: Object.values(Role),
    required: true,
    default: Role.TRAVELER,
  })
  role: Role;

  @Prop({
    type: String,
    enum: Object.values(AccountStatus),
    required: true,
    default: AccountStatus.ACTIVE,
  })
  status: AccountStatus;

  @Prop({ type: ModeratorAssignmentSchema, default: null })
  moderatorAssignment: ModeratorAssignment | null;

  @Prop({ type: UserProfileSchema, default: () => ({}) }) // TODO(VERIFY-12)
  profile: UserProfile;

  @Prop({ type: UserPreferencesSchema, default: () => ({}) })
  preferences: UserPreferences;

  // null only for seeded accounts that never went through registration.
  @Prop({ type: TermsConsentSchema, default: null })
  termsConsent: TermsConsent | null;

  // ACC-02: set once the user follows the emailed link; booking requires it.
  @Prop({ type: Date, default: null })
  emailVerifiedAt: Date | null;

  @Prop({ type: EmailVerificationSchema, default: null, select: false })
  emailVerification: EmailVerification | null;

  @Prop({ type: PasswordResetSchema, default: null, select: false })
  passwordReset: PasswordReset | null;

  @Prop({
    type: Number,
    required: true,
    default: 0,
    min: 0,
    validate: integerValidator,
  })
  failedLoginAttempts: number;

  @Prop({ type: Date, default: null })
  lockedUntil: Date | null;

  @Prop({
    type: Number,
    required: true,
    default: 0,
    min: 0,
    validate: integerValidator,
  })
  tokenVersion: number;

  @Prop({ type: Date, default: null })
  passwordChangedAt: Date | null;

  @Prop({ type: Boolean, required: true, default: false })
  mustChangePassword: boolean;

  @Prop({ type: Date, default: null })
  lastLoginAt: Date | null;

  @Prop({ type: Date, default: null })
  deactivatedAt: Date | null;
}

export type UserDocument = HydratedDocument<User>;
export const UserSchema = SchemaFactory.createForClass(User);

const MODERATOR_PROVIDER_TYPES: Partial<Record<Role, ProviderType>> = {
  [Role.AIRLINE_MODERATOR]: ProviderType.AIRLINE,
  [Role.HOTEL_MODERATOR]: ProviderType.HOTEL,
};

UserSchema.pre('validate', function () {
  const expectedProviderType = MODERATOR_PROVIDER_TYPES[this.role];
  const assignment = this.moderatorAssignment;

  if (Boolean(expectedProviderType) !== (assignment != null)) {
    this.invalidate(
      'moderatorAssignment',
      'moderatorAssignment is required for moderators and forbidden for other roles',
    );
  } else if (assignment && assignment.providerType !== expectedProviderType) {
    this.invalidate(
      'moderatorAssignment.providerType',
      `providerType must be ${expectedProviderType} for role ${this.role}`,
    );
  }
});

UserSchema.index({ email: 1 }, { unique: true }); // TODO(VERIFY-13)
UserSchema.index({ role: 1, status: 1, createdAt: -1 });
UserSchema.index({ 'moderatorAssignment.providerId': 1 });
UserSchema.index(
  { 'emailVerification.tokenHash': 1 },
  { partialFilterExpression: { 'emailVerification.tokenHash': { $type: 'string' } } },
);
UserSchema.index(
  { 'passwordReset.tokenHash': 1 },
  { partialFilterExpression: { 'passwordReset.tokenHash': { $type: 'string' } } },
);
