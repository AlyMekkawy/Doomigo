import { ConflictException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, isValidObjectId } from 'mongoose';

import { Role } from '../../common/enums/shared.enums';
import { AccountStatus } from './users.enums';

import {
  LOCKOUT_MINUTES,
  MAX_FAILED_LOGINS,
} from '../../config/business.constants';
import { User, UserDocument } from './schemas/user.schema';

const MONGO_DUPLICATE_KEY = 11000;

export interface AuthUser {
  _id: Types.ObjectId;
  name: string;
  email: string;
  role: Role;
  status: AccountStatus;
  tokenVersion: number;
}

export type FailedLoginResult =
  | { locked: true; lockedUntil: Date }
  | { locked: false; lockedUntil: null };

export interface CreateTravelerInput {
  name: string;
  email: string;
  passwordHash: string;
  termsAcceptedAt: Date;
}

@Injectable()
export class UsersService {
  constructor(@InjectModel(User.name) private readonly userModel: Model<User>) {}

  // Role is never accepted from callers; the schema default (TRAVELER) applies.
  // The unique email index is the race-safe uniqueness guarantee.
  async createTraveler(input: CreateTravelerInput): Promise<UserDocument> {
    try {
      return await this.userModel.create({
        name: input.name,
        email: input.email,
        passwordHash: input.passwordHash,
        termsConsent: { acceptedAt: input.termsAcceptedAt, revokedAt: null },
      });
    } catch (error) {
      if ((error as { code?: number })?.code === MONGO_DUPLICATE_KEY) {
        const message = 'Email is already registered';
        throw new ConflictException({
          statusCode: 409,
          code: 'EMAIL_TAKEN',
          message,
          details: { email: [message] },
        });
      }
      throw error;
    }
  }

  // ACC-05: the only lookup that loads passwordHash (select: false elsewhere).
  findByEmailForLogin(email: string): Promise<UserDocument | null> {
    return this.userModel
      .findOne({ email: email.trim().toLowerCase() })
      .select('+passwordHash')
      .exec();
  }

  // Used by the auth guard and token refresh on every authenticated request.
  findForAuth(id: string | Types.ObjectId): Promise<AuthUser | null> {
    if (!isValidObjectId(id)) return Promise.resolve(null);
    return this.userModel
      .findById(id)
      .select({ name: 1, email: 1, role: 1, status: 1, tokenVersion: 1 })
      .lean<AuthUser>()
      .exec();
  }

  // ACC-06: one atomic update, so parallel failures cannot skip or double-apply the lock.
  // Attempts made while a lock is active do not match the filter and are not counted.
  // On the MAX_FAILED_LOGINS-th failure the lock is set and the counter resets (SCHEMA.md §2.1).
  async recordFailedLogin(id: Types.ObjectId, now: Date): Promise<FailedLoginResult> {
    const lockUntil = new Date(now.getTime() + LOCKOUT_MINUTES * 60_000);
    const reachedMax = {
      $gte: [{ $add: ['$failedLoginAttempts', 1] }, MAX_FAILED_LOGINS],
    };

    const updated = await this.userModel
      .findOneAndUpdate(
        {
          _id: id,
          $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }],
        },
        [
          {
            $set: {
              lockedUntil: { $cond: [reachedMax, lockUntil, null] },
              failedLoginAttempts: {
                $cond: [reachedMax, 0, { $add: ['$failedLoginAttempts', 1] }],
              },
            },
          },
        ],
        { returnDocument: 'after', updatePipeline: true },
      )
      .select({ lockedUntil: 1 })
      .lean<{ lockedUntil: Date | null }>()
      .exec();

    if (!updated) {
      // A concurrent request already locked the account.
      const current = await this.userModel
        .findById(id)
        .select({ lockedUntil: 1 })
        .lean<{ lockedUntil: Date | null }>()
        .exec();
      return { locked: true, lockedUntil: current?.lockedUntil ?? lockUntil };
    }

    return updated.lockedUntil
      ? { locked: true, lockedUntil: updated.lockedUntil }
      : { locked: false, lockedUntil: null };
  }

  // ACC-06: a successful login resets the failure counter and any expired lock.
  async recordSuccessfulLogin(id: Types.ObjectId, now: Date): Promise<void> {
    await this.userModel
      .updateOne(
        { _id: id },
        {
          $set: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: now },
        },
      )
      .exec();
  }
}
