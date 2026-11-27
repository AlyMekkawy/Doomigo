import { ConflictException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  ClientSession,
  Model,
  QueryFilter,
  Types,
  isValidObjectId,
} from 'mongoose';

import type { Paginated } from '../../common/dto/pagination-query.dto';

import { Role } from '../../common/enums/shared.enums';
import {
  LOCKOUT_MINUTES,
  MAX_FAILED_LOGINS,
} from '../../config/business.constants';
import { User, UserDocument } from './schemas/user.schema';
import { AccountStatus, ProviderType } from './users.enums';

const MONGO_DUPLICATE_KEY = 11000;

// ACC-01 / ACC-13: the same 409 for a taken email, whoever creates the account.
const emailTaken = () => {
  const message = 'Email is already registered';
  return new ConflictException({
    statusCode: 409,
    code: 'EMAIL_TAKEN',
    message,
    details: { email: [message] },
  });
};

export interface AuthUser {
  _id: Types.ObjectId;
  name: string;
  email: string;
  role: Role;
  status: AccountStatus;
  tokenVersion: number;
  // ACC-02: absent on accounts created before email verification existed (unverified).
  emailVerifiedAt?: Date | null;
  // ACC-13: a moderator's single hotel or airline; null/absent for travelers and admins.
  moderatorAssignment?: {
    providerType: ProviderType;
    providerId: Types.ObjectId;
  } | null;
}

// ACC-02: a pending verification link (only the token's hash is stored).
export interface EmailVerificationRecord {
  tokenHash: string;
  expiresAt: Date;
  sentAt: Date;
}

// ACC-07: same shape as the verification record.
export type PasswordResetRecord = EmailVerificationRecord;

export interface EmailVerificationState {
  _id: Types.ObjectId;
  name: string;
  email: string;
  status: AccountStatus;
  emailVerifiedAt?: Date | null;
  emailVerification?: EmailVerificationRecord | null;
}

export interface PasswordChangeUser extends AuthUser {
  mustChangePassword: boolean;
  passwordHash: string;
  lockedUntil: Date | null;
}

// ACC-07a: roles whose passwords an admin may reset. Admin accounts are excluded.
export const RESETTABLE_ROLES: Role[] = [
  Role.TRAVELER,
  Role.AIRLINE_MODERATOR,
  Role.HOTEL_MODERATOR,
];

export type AdminResetResult =
  | { outcome: 'RESET'; userId: Types.ObjectId; role: Role }
  | { outcome: 'NOT_FOUND' }
  | { outcome: 'FORBIDDEN_TARGET' };

// ACC-16 (travelers) and ACC-15 (moderators): roles an admin may suspend and reactivate.
// Admin accounts are excluded, which also stops an admin from suspending themselves.
export const SUSPENDABLE_ROLES: Role[] = [
  Role.TRAVELER,
  Role.AIRLINE_MODERATOR,
  Role.HOTEL_MODERATOR,
];

export type AccountStatusChangeResult =
  | { outcome: 'CHANGED'; userId: Types.ObjectId; role: Role }
  | { outcome: 'NOT_FOUND' }
  | { outcome: 'FORBIDDEN_TARGET' }
  | { outcome: 'INVALID_STATE' };

export type FailedLoginResult =
  { locked: true; lockedUntil: Date } | { locked: false; lockedUntil: null };

// ACC-05: `attempt` is this check's position (1..MAX_FAILED_LOGINS) in the current window.
export type LoginAttemptReservation =
  { reserved: true; attempt: number } | { reserved: false; lockedUntil: Date };

// ACC-12: how a deactivated (or missing) account is shown next to its comments and reviews.
export const DELETED_USER_NAME = 'Deleted user';

// No lock, or one that has already run out.
const notLockedAt = (now: Date) => ({
  $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }],
});

export interface CreateTravelerInput {
  name: string;
  email: string;
  passwordHash: string;
  termsAcceptedAt: Date;
  // ACC-02: the first verification link, stored with the new account.
  emailVerification?: EmailVerificationRecord;
}

// ACC-13: a moderator account created by an admin, linked to one provider.
export interface CreateModeratorInput {
  name: string;
  email: string;
  passwordHash: string;
  role: Role.AIRLINE_MODERATOR | Role.HOTEL_MODERATOR;
  providerType: ProviderType;
  providerId: string;
  assignedBy: string;
}

export interface UpdateUserProfileInput {
  name?: string;
  phone?: string;
  displayCurrency?: string;
}

export interface UserProfileView {
  id: string;
  name: string;
  email: string;
  role: Role;
  phone: string | null;
  displayCurrency: string | null;
}

export interface ListAccountsInput {
  page: number;
  limit: number;
  search?: string;
  role?: Role;
  status?: AccountStatus;
}

// ACC-14: one row of the admin account list.
export interface AccountListItem {
  id: string;
  name: string;
  email: string;
  role: Role;
  status: AccountStatus;
  registeredAt: Date;
}

interface StoredAccountListItem {
  _id: Types.ObjectId;
  name: string;
  email: string;
  role: Role;
  status: AccountStatus;
  createdAt: Date;
}

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface StoredUserProfile {
  _id: Types.ObjectId;
  name: string;
  email: string;
  role: Role;
  profile?: { phone?: string };
  preferences?: { displayCurrency?: string };
}

// ACC-09: the profile fields, read and written by GET and PATCH /api/users/me.
const PROFILE_FIELDS = {
  name: 1,
  email: 1,
  role: 1,
  'profile.phone': 1,
  'preferences.displayCurrency': 1,
} as const;

const toProfileView = (user: StoredUserProfile): UserProfileView => ({
  id: user._id.toString(),
  name: user.name,
  email: user.email,
  role: user.role,
  phone: user.profile?.phone ?? null,
  displayCurrency: user.preferences?.displayCurrency ?? null,
});

// ACC-12: what a booking module answers when a user deactivates their own account. The
// booking modules register one each (they import this module; it must not import them), the
// same callback pattern as PaymentsService.registerBookingHandler.
export interface AccountDeactivationHandler {
  // "Deactivation is blocked while the user has upcoming Confirmed bookings": how many.
  countUpcomingConfirmed(
    userId: Types.ObjectId,
    now: Date,
    session: ClientSession,
  ): Promise<number>;
  // A payment still in progress is cancelled: every PENDING_PAYMENT booking of the user
  // becomes EXPIRED and its inventory is released, in the deactivation's transaction.
  // Returns the ids it expired.
  expirePending(
    userId: Types.ObjectId,
    now: Date,
    session: ClientSession,
  ): Promise<string[]>;
  // After the commit: cancel those bookings' PaymentIntents (best effort).
  afterExpired(bookingIds: string[]): Promise<void>;
}

// ACC-12: the keys of the 409 details, one per booking module.
export type DeactivationBookingKind = 'flightBookings' | 'hotelReservations';

@Injectable()
export class UsersService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<User>,
  ) {}

  private readonly deactivationHandlers = new Map<
    DeactivationBookingKind,
    AccountDeactivationHandler
  >();

  // ACC-12: called by each booking module on startup.
  registerDeactivationHandler(
    kind: DeactivationBookingKind,
    handler: AccountDeactivationHandler,
  ): void {
    this.deactivationHandlers.set(kind, handler);
  }

  getDeactivationHandlers(): [
    DeactivationBookingKind,
    AccountDeactivationHandler,
  ][] {
    return [...this.deactivationHandlers.entries()];
  }

  // ACC-12: the soft delete, one conditional update: only an ACTIVE account that is not an
  // admin. tokenVersion is incremented, so every access token and session ends at once (the
  // guard and refresh check it); a pending password-reset link stops working. The email stays
  // reserved (VERIFY-13). Returns whether this call deactivated it.
  async deactivateOwnAccount(
    id: Types.ObjectId,
    now: Date,
    session?: ClientSession,
  ): Promise<boolean> {
    const result = await this.userModel
      .updateOne(
        { _id: id, status: AccountStatus.ACTIVE, role: { $ne: Role.ADMIN } },
        {
          $set: {
            status: AccountStatus.DEACTIVATED,
            deactivatedAt: now,
            passwordReset: null,
          },
          $inc: { tokenVersion: 1 },
        },
        { session },
      )
      .exec();
    return result.matchedCount === 1;
  }

  // Role is never accepted from callers; the schema default (TRAVELER) applies.
  // The unique email index is the race-safe uniqueness guarantee.
  async createTraveler(input: CreateTravelerInput): Promise<UserDocument> {
    try {
      return await this.userModel.create({
        name: input.name,
        email: input.email,
        passwordHash: input.passwordHash,
        termsConsent: { acceptedAt: input.termsAcceptedAt, revokedAt: null },
        emailVerification: input.emailVerification ?? null,
      });
    } catch (error) {
      if ((error as { code?: number })?.code === MONGO_DUPLICATE_KEY) {
        throw emailTaken();
      }
      throw error;
    }
  }

  // ACC-13: the account starts in the state an ACC-07a reset leaves it in
  // (mustChangePassword), so its first login yields only a password-change token. The
  // schema's pre-validate hook checks that role and providerType match.
  // `session`: the caller's transaction (GEN-07: with its audit entry).
  async createModerator(
    input: CreateModeratorInput,
    session?: ClientSession,
  ): Promise<UserDocument> {
    try {
      const [user] = await this.userModel.create(
        [
          {
            name: input.name,
            email: input.email,
            passwordHash: input.passwordHash,
            role: input.role,
            mustChangePassword: true,
            moderatorAssignment: {
              providerType: input.providerType,
              providerId: new Types.ObjectId(input.providerId),
              assignedAt: new Date(),
              assignedBy: new Types.ObjectId(input.assignedBy),
            },
          },
        ],
        { session },
      );
      return user;
    } catch (error) {
      if ((error as { code?: number })?.code === MONGO_DUPLICATE_KEY) {
        throw emailTaken();
      }
      throw error;
    }
  }

  // ACC-09: all supplied profile fields are persisted together in one update.
  async updateProfile(
    id: string,
    input: UpdateUserProfileInput,
  ): Promise<UserProfileView | null> {
    if (!isValidObjectId(id)) return null;

    const fields: Record<string, string> = {};
    if (input.name !== undefined) fields.name = input.name;
    if (input.phone !== undefined) fields['profile.phone'] = input.phone;
    if (input.displayCurrency !== undefined) {
      fields['preferences.displayCurrency'] = input.displayCurrency;
    }

    const user = await this.userModel
      .findOneAndUpdate(
        { _id: id, status: AccountStatus.ACTIVE },
        { $set: fields },
        { returnDocument: 'after', runValidators: true },
      )
      .select(PROFILE_FIELDS)
      .lean<StoredUserProfile>()
      .exec();

    return user ? toProfileView(user) : null;
  }

  // ACC-11 / ACC-09: the session user's own profile (GET /api/users/me), the same view PATCH
  // returns. Null when the account is gone or no longer active (the caller answers 401).
  async findProfile(id: string): Promise<UserProfileView | null> {
    if (!isValidObjectId(id)) return null;
    const user = await this.userModel
      .findOne({ _id: id, status: AccountStatus.ACTIVE })
      .select(PROFILE_FIELDS)
      .lean<StoredUserProfile>()
      .exec();
    return user ? toProfileView(user) : null;
  }

  // ACC-05: loads passwordHash (select: false elsewhere) to verify a login.
  findByEmailForLogin(email: string): Promise<UserDocument | null> {
    return this.userModel
      .findOne({ email: email.trim().toLowerCase() })
      .select('+passwordHash')
      .exec();
  }

  async findAssignedProviderId(
    userId: string,
    providerType: ProviderType,
  ): Promise<string | null> {
    if (!isValidObjectId(userId)) return null;

    const user = await this.userModel
      .findById(userId)
      .select({ moderatorAssignment: 1 })
      .lean<{
        moderatorAssignment?: {
          providerType: ProviderType;
          providerId: Types.ObjectId;
        } | null;
      }>()
      .exec();

    const assignment = user?.moderatorAssignment;
    return assignment?.providerType === providerType
      ? assignment.providerId.toString()
      : null;
  }

  // Used by the auth guard and token refresh on every authenticated request.
  findForAuth(id: string | Types.ObjectId): Promise<AuthUser | null> {
    if (!isValidObjectId(id)) return Promise.resolve(null);
    return this.userModel
      .findById(id)
      .select({
        name: 1,
        email: 1,
        role: 1,
        status: 1,
        tokenVersion: 1,
        emailVerifiedAt: 1,
        moderatorAssignment: 1,
      })
      .lean<AuthUser>()
      .exec();
  }

  // ACC-02: what the resend flow needs to decide between sending, 409 and 429.
  findEmailVerificationState(
    id: string | Types.ObjectId,
  ): Promise<EmailVerificationState | null> {
    if (!isValidObjectId(id)) return Promise.resolve(null);
    return this.userModel
      .findById(id)
      .select({
        name: 1,
        email: 1,
        status: 1,
        emailVerifiedAt: 1,
        emailVerification: 1,
      })
      .lean<EmailVerificationState>()
      .exec();
  }

  // ACC-02: replaces the pending link of an unverified, active account, but only when the
  // previous link was sent at or before resendAfter (the cooldown). Returns false otherwise.
  async replaceEmailVerification(
    id: string | Types.ObjectId,
    verification: EmailVerificationRecord,
    resendAfter: Date,
  ): Promise<boolean> {
    const result = await this.userModel
      .updateOne(
        {
          _id: id,
          status: AccountStatus.ACTIVE,
          emailVerifiedAt: null,
          $or: [
            { emailVerification: null },
            { 'emailVerification.sentAt': { $lte: resendAfter } },
          ],
        },
        { $set: { emailVerification: verification } },
      )
      .exec();
    return result.matchedCount === 1;
  }

  // ACC-02: one conditional update, so a link verifies at most once and never after expiry.
  async verifyEmail(tokenHash: string, now: Date): Promise<boolean> {
    const result = await this.userModel
      .updateOne(
        {
          'emailVerification.tokenHash': tokenHash,
          'emailVerification.expiresAt': { $gt: now },
          emailVerifiedAt: null,
          status: AccountStatus.ACTIVE,
        },
        { $set: { emailVerifiedAt: now, emailVerification: null } },
      )
      .exec();
    return result.matchedCount === 1;
  }

  // ACC-07: the account a forgotten-password link may be sent to. Only ACTIVE accounts:
  // suspended or deactivated ones get no link, and the caller answers the same either way.
  findForPasswordResetRequest(
    email: string,
  ): Promise<{ _id: Types.ObjectId; name: string; email: string } | null> {
    return this.userModel
      .findOne({
        email: email.trim().toLowerCase(),
        status: AccountStatus.ACTIVE,
      })
      .select({ name: 1, email: 1 })
      .lean<{ _id: Types.ObjectId; name: string; email: string }>()
      .exec();
  }

  // ACC-07: overwrites any earlier link, so only the newest one can be used.
  async replacePasswordReset(
    id: Types.ObjectId,
    reset: PasswordResetRecord,
  ): Promise<boolean> {
    const result = await this.userModel
      .updateOne(
        { _id: id, status: AccountStatus.ACTIVE },
        { $set: { passwordReset: reset } },
      )
      .exec();
    return result.matchedCount === 1;
  }

  // ACC-07: one conditional update, so a link sets a password at most once and never after
  // expiry. Lifts the lockout (ACC-05), drops a pending forced change (ACC-07a) and bumps
  // tokenVersion, which invalidates every access token. Returns the user id, or null.
  async consumePasswordReset(
    tokenHash: string,
    passwordHash: string,
    now: Date,
  ): Promise<Types.ObjectId | null> {
    const user = await this.userModel
      .findOneAndUpdate(
        {
          'passwordReset.tokenHash': tokenHash,
          'passwordReset.expiresAt': { $gt: now },
          status: AccountStatus.ACTIVE,
        },
        {
          $set: {
            passwordHash,
            passwordChangedAt: now,
            mustChangePassword: false,
            failedLoginAttempts: 0,
            lockedUntil: null,
            passwordReset: null,
          },
          $inc: { tokenVersion: 1 },
        },
        { projection: { _id: 1 } },
      )
      .lean<{ _id: Types.ObjectId }>()
      .exec();
    return user?._id ?? null;
  }

  // ACC-07a / ACC-08: loads the hash, reset and lockout state for a password change.
  findForPasswordChange(id: string): Promise<PasswordChangeUser | null> {
    if (!isValidObjectId(id)) return Promise.resolve(null);
    return this.userModel
      .findById(id)
      .select(
        'name email role status tokenVersion emailVerifiedAt moderatorAssignment mustChangePassword lockedUntil +passwordHash',
      )
      .lean<PasswordChangeUser>()
      .exec();
  }

  // ACC-07a: an admin replaces a traveler's or moderator's password with a temporary one.
  // In one conditional update: new hash, forced change at next login, lockout lifted,
  // tokenVersion bumped (invalidates every access token and session).
  // `session`: runs inside the caller's transaction (GEN-07: with its audit entry).
  async adminResetPassword(
    id: string,
    passwordHash: string,
    session?: ClientSession,
  ): Promise<AdminResetResult> {
    if (!isValidObjectId(id)) return { outcome: 'NOT_FOUND' };
    const target = await this.userModel
      .findById(id)
      .select({ role: 1, status: 1 })
      .session(session ?? null)
      .lean<{ _id: Types.ObjectId; role: Role; status: AccountStatus }>()
      .exec();
    if (!target || target.status === AccountStatus.DEACTIVATED) {
      return { outcome: 'NOT_FOUND' };
    }
    if (!RESETTABLE_ROLES.includes(target.role)) {
      return { outcome: 'FORBIDDEN_TARGET' };
    }

    const result = await this.userModel
      .updateOne(
        {
          _id: target._id,
          role: { $in: RESETTABLE_ROLES },
          status: { $ne: AccountStatus.DEACTIVATED },
        },
        {
          $set: {
            passwordHash,
            mustChangePassword: true,
            failedLoginAttempts: 0,
            lockedUntil: null,
            passwordReset: null, // ACC-07: a password change voids pending reset links
          },
          $inc: { tokenVersion: 1 },
        },
        { session },
      )
      .exec();
    return result.matchedCount === 1
      ? { outcome: 'RESET', userId: target._id, role: target.role }
      : { outcome: 'NOT_FOUND' };
  }

  // ACC-15: the moderators assigned to this airline or hotel, for provider notifications.
  // Deactivated (deleted) accounts are left out; suspended ones still see it later.
  async findModeratorIdsByProvider(
    providerType: ProviderType,
    providerId: string,
  ): Promise<Types.ObjectId[]> {
    if (!isValidObjectId(providerId)) return [];
    const moderators = await this.userModel
      .find({
        'moderatorAssignment.providerType': providerType,
        'moderatorAssignment.providerId': new Types.ObjectId(providerId),
        status: { $ne: AccountStatus.DEACTIVATED },
      })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }[]>()
      .exec();
    return moderators.map((moderator) => moderator._id);
  }

  // ACC-16 / ACC-15: ACTIVE -> SUSPENDED. tokenVersion is incremented so every access
  // token and session issued before the suspension stays invalid after a reactivation.
  suspendAccount(
    id: string,
    session?: ClientSession,
  ): Promise<AccountStatusChangeResult> {
    return this.changeAccountStatus(
      id,
      AccountStatus.ACTIVE,
      {
        $set: { status: AccountStatus.SUSPENDED },
        $inc: { tokenVersion: 1 },
      },
      session,
    );
  }

  // ACC-16 / ACC-15: SUSPENDED -> ACTIVE. Never applies to DEACTIVATED (deleted) accounts.
  reactivateAccount(
    id: string,
    session?: ClientSession,
  ): Promise<AccountStatusChangeResult> {
    return this.changeAccountStatus(
      id,
      AccountStatus.SUSPENDED,
      { $set: { status: AccountStatus.ACTIVE } },
      session,
    );
  }

  // Reads the target first to tell the outcomes apart, then changes the status in one
  // conditional update, so two admins acting at once produce a single change.
  // `session`: runs inside the caller's transaction (GEN-07: with its audit entry).
  private async changeAccountStatus(
    id: string,
    from: AccountStatus,
    update: { $set: { status: AccountStatus }; $inc?: { tokenVersion: 1 } },
    session?: ClientSession,
  ): Promise<AccountStatusChangeResult> {
    if (!isValidObjectId(id)) return { outcome: 'NOT_FOUND' };
    const target = await this.userModel
      .findById(id)
      .select({ role: 1, status: 1 })
      .session(session ?? null)
      .lean<{ _id: Types.ObjectId; role: Role; status: AccountStatus }>()
      .exec();
    if (!target || target.status === AccountStatus.DEACTIVATED) {
      return { outcome: 'NOT_FOUND' };
    }
    if (!SUSPENDABLE_ROLES.includes(target.role)) {
      return { outcome: 'FORBIDDEN_TARGET' };
    }
    if (target.status !== from) return { outcome: 'INVALID_STATE' };

    const result = await this.userModel
      .updateOne(
        { _id: target._id, role: { $in: SUSPENDABLE_ROLES }, status: from },
        update,
        { session },
      )
      .exec();
    // No match means another request changed the status in between.
    return result.matchedCount === 1
      ? { outcome: 'CHANGED', userId: target._id, role: target.role }
      : { outcome: 'INVALID_STATE' };
  }

  // ACC-07a: the user replaces the temporary password. Conditional on the tokenVersion the
  // change token was issued for, so each token works once even under concurrency.
  async completePasswordChange(
    id: string,
    tokenVersion: number,
    passwordHash: string,
    now: Date,
  ): Promise<boolean> {
    if (!isValidObjectId(id)) return false;
    const result = await this.userModel
      .updateOne(
        {
          _id: id,
          tokenVersion,
          mustChangePassword: true,
          status: AccountStatus.ACTIVE,
        },
        {
          $set: {
            passwordHash,
            mustChangePassword: false,
            passwordChangedAt: now,
            passwordReset: null, // ACC-07
          },
          $inc: { tokenVersion: 1 },
        },
      )
      .exec();
    return result.matchedCount === 1;
  }

  // ACC-05: every password check first reserves one of the MAX_FAILED_LOGINS attempts in a
  // single atomic update, BEFORE the (slow) bcrypt compare. Requests sent in parallel therefore
  // cannot all be checked: at most MAX_FAILED_LOGINS passwords are compared per lock window.
  // When the attempts are used up while their checks are still running, the account is locked
  // straight away, so a correct password among them cannot log in either (SCHEMA.md §2.1).
  async reserveLoginAttempt(
    id: Types.ObjectId,
    now: Date,
  ): Promise<LoginAttemptReservation> {
    const reserved = await this.userModel
      .findOneAndUpdate(
        {
          _id: id,
          ...notLockedAt(now),
          failedLoginAttempts: { $not: { $gte: MAX_FAILED_LOGINS } },
        },
        [
          {
            $set: {
              lockedUntil: null,
              failedLoginAttempts: {
                $add: [{ $ifNull: ['$failedLoginAttempts', 0] }, 1],
              },
            },
          },
        ],
        { returnDocument: 'after', updatePipeline: true },
      )
      .select({ failedLoginAttempts: 1 })
      .lean<{ failedLoginAttempts: number }>()
      .exec();
    if (reserved) {
      return { reserved: true, attempt: reserved.failedLoginAttempts };
    }

    // Already locked, or every attempt is taken by checks still running: lock now.
    return { reserved: false, lockedUntil: await this.lock(id, now) };
  }

  // ACC-05: a failed check keeps its reserved attempt; the one that used the last attempt
  // locks the account for LOCKOUT_MINUTES and resets the counter.
  async recordFailedLogin(
    id: Types.ObjectId,
    attempt: number,
    now: Date,
  ): Promise<FailedLoginResult> {
    if (attempt < MAX_FAILED_LOGINS) {
      return { locked: false, lockedUntil: null };
    }
    return { locked: true, lockedUntil: await this.lock(id, now) };
  }

  // ACC-05: a correct password resets the counter, unless a concurrent request locked the
  // account while this password was being checked. Returns false when locked.
  // `markLogin: false` (correct password, but no session is started) leaves lastLoginAt alone.
  async recordSuccessfulLogin(
    id: Types.ObjectId,
    now: Date,
    { markLogin = true }: { markLogin?: boolean } = {},
  ): Promise<boolean> {
    const result = await this.userModel
      .updateOne(
        { _id: id, ...notLockedAt(now) },
        {
          $set: {
            failedLoginAttempts: 0,
            lockedUntil: null,
            ...(markLogin && { lastLoginAt: now }),
          },
        },
      )
      .exec();
    return result.matchedCount === 1;
  }

  // The end of the account's active lock (a fresh LOCKOUT_MINUTES if it just expired).
  async findLockEnd(id: Types.ObjectId, now: Date): Promise<Date> {
    const current = await this.userModel
      .findById(id)
      .select({ lockedUntil: 1 })
      .lean<{ lockedUntil: Date | null }>()
      .exec();
    return current?.lockedUntil && current.lockedUntil > now
      ? current.lockedUntil
      : new Date(now.getTime() + LOCKOUT_MINUTES * 60_000);
  }

  // Sets the lock unless one is already active, and returns the lock end that applies.
  private async lock(id: Types.ObjectId, now: Date): Promise<Date> {
    await this.userModel
      .updateOne(
        { _id: id, ...notLockedAt(now) },
        {
          $set: {
            lockedUntil: new Date(now.getTime() + LOCKOUT_MINUTES * 60_000),
            failedLoginAttempts: 0,
          },
        },
      )
      .exec();
    return this.findLockEnd(id, now);
  }

  // ACC-08: a logged-in user replaces their password after re-authenticating.
  // Conditional on the tokenVersion read before the check, so a concurrent change or
  // admin reset wins; resets the failed-login counter (correct password was given).
  async changePassword(
    id: string,
    tokenVersion: number,
    passwordHash: string,
    now: Date,
  ): Promise<boolean> {
    if (!isValidObjectId(id)) return false;
    const result = await this.userModel
      .updateOne(
        { _id: id, tokenVersion, status: AccountStatus.ACTIVE },
        {
          $set: {
            passwordHash,
            passwordChangedAt: now,
            failedLoginAttempts: 0,
            passwordReset: null, // ACC-07
          },
          $inc: { tokenVersion: 1 },
        },
      )
      .exec();
    return result.matchedCount === 1;
  }

  // ACC-17: name and email by id for admin listings; users of any status are included.
  async findSummariesByIds(
    ids: string[],
  ): Promise<Map<string, { name: string; email: string }>> {
    const validIds = [...new Set(ids)].filter((id) => isValidObjectId(id));
    if (validIds.length === 0) return new Map();

    const users = await this.userModel
      .find({ _id: { $in: validIds } })
      .select({ name: 1, email: 1 })
      .lean<{ _id: Types.ObjectId; name: string; email: string }[]>()
      .exec();
    return new Map(
      users.map((user) => [
        user._id.toString(),
        { name: user.name, email: user.email },
      ]),
    );
  }

  // Public author display data: name and status only, never the email.
  async findPublicAuthorsByIds(
    ids: string[],
  ): Promise<Map<string, { name: string; status: AccountStatus }>> {
    const validIds = [...new Set(ids)].filter((id) => isValidObjectId(id));
    if (validIds.length === 0) return new Map();

    const users = await this.userModel
      .find({ _id: { $in: validIds } })
      .select({ name: 1, status: 1 })
      .lean<{ _id: Types.ObjectId; name: string; status: AccountStatus }[]>()
      .exec();
    return new Map(
      users.map((user) => [
        user._id.toString(),
        { name: user.name, status: user.status },
      ]),
    );
  }

  // BLG-12: public author page data (name, join date, status); never the email.
  async findPublicAuthor(
    id: string,
  ): Promise<{ name: string; status: AccountStatus; createdAt: Date } | null> {
    if (!isValidObjectId(id)) return null;
    return this.userModel
      .findById(id)
      .select({ name: 1, status: 1, createdAt: 1 })
      .lean<{ name: string; status: AccountStatus; createdAt: Date }>()
      .exec();
  }

  // ACC-12: ids of deactivated accounts, so their content can be left out of public reads.
  async findDeactivatedUserIds(): Promise<Types.ObjectId[]> {
    const users = await this.userModel
      .find({ status: AccountStatus.DEACTIVATED })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }[]>()
      .exec();
    return users.map((user) => user._id);
  }

  // ITN-18 / ACC-09: the user's preferred currency, or null when they never chose one.
  async findDisplayCurrency(id: string): Promise<string | null> {
    if (!isValidObjectId(id)) return null;
    const user = await this.userModel
      .findById(id)
      .select({ 'preferences.displayCurrency': 1 })
      .lean<{ preferences?: { displayCurrency?: string } }>()
      .exec();
    return user?.preferences?.displayCurrency ?? null;
  }

  // BLG-09: ids of accounts that are not deactivated whose name contains `keyword` (literal,
  // case-insensitive), so posts can be searched by author name.
  async findIdsByName(keyword: string): Promise<Types.ObjectId[]> {
    const users = await this.userModel
      .find({
        name: { $regex: escapeRegex(keyword), $options: 'i' },
        status: { $ne: AccountStatus.DEACTIVATED },
      })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }[]>()
      .exec();
    return users.map((user) => user._id);
  }

  // ACC-14: every account (any role or status), newest registration first.
  // `search` is a literal, case-insensitive substring of the name or email.
  async listAccounts(
    input: ListAccountsInput,
  ): Promise<Paginated<AccountListItem>> {
    const filter: QueryFilter<User> = {};
    if (input.role) filter.role = input.role;
    if (input.status) filter.status = input.status;
    if (input.search) {
      const pattern = new RegExp(escapeRegex(input.search), 'i');
      filter.$or = [{ name: pattern }, { email: pattern }];
    }

    const [rows, total] = await Promise.all([
      this.userModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((input.page - 1) * input.limit)
        .limit(input.limit)
        .select({ name: 1, email: 1, role: 1, status: 1, createdAt: 1 })
        .lean<StoredAccountListItem[]>()
        .exec(),
      this.userModel.countDocuments(filter).exec(),
    ]);

    return {
      items: rows.map((row) => ({
        id: row._id.toString(),
        name: row.name,
        email: row.email,
        role: row.role,
        status: row.status,
        registeredAt: row.createdAt,
      })),
      page: input.page,
      limit: input.limit,
      total,
    };
  }
}
