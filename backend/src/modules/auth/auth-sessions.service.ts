import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'node:crypto';
import { Model, Types, isValidObjectId } from 'mongoose';

import { SESSION_IDLE_MINUTES } from '../../config/business.constants';
import { AuthSession } from './schemas/auth-session.schema';

export interface LiveSession {
  sessionId: string;
  userId: Types.ObjectId;
  tokenVersion: number;
}

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

const newRefreshToken = () => randomBytes(32).toString('base64url');

const idleDeadline = (now: Date) =>
  new Date(now.getTime() + SESSION_IDLE_MINUTES * 60_000);

// Filter matching sessions that are neither revoked nor idle-expired.
const live = (now: Date) => ({ revokedAt: null, expiresAt: { $gt: now } });

@Injectable()
export class AuthSessionsService {
  constructor(
    @InjectModel(AuthSession.name)
    private readonly sessionModel: Model<AuthSession>,
  ) {}

  async create(
    userId: Types.ObjectId,
    tokenVersion: number,
    now: Date,
  ): Promise<{ sessionId: string; refreshToken: string }> {
    const refreshToken = newRefreshToken();
    const session = await this.sessionModel.create({
      userId,
      tokenVersion,
      refreshTokenHash: hashToken(refreshToken),
      lastActivityAt: now,
      expiresAt: idleDeadline(now),
      revokedAt: null,
    });
    return { sessionId: session._id.toString(), refreshToken };
  }

  // Called on every authenticated request: atomically checks the session is live
  // and slides its idle deadline. Returns false if it is revoked or idle-expired.
  async touch(sessionId: string, userId: string, now: Date): Promise<boolean> {
    if (!isValidObjectId(sessionId) || !isValidObjectId(userId)) return false;
    const result = await this.sessionModel
      .updateOne(
        { _id: sessionId, userId, ...live(now) },
        { $set: { lastActivityAt: now, expiresAt: idleDeadline(now) } },
      )
      .exec();
    return result.matchedCount === 1;
  }

  // Atomically swaps the refresh token for a new one and slides the idle deadline.
  // A revoked, expired, unknown or already-rotated token yields null.
  async rotate(
    refreshToken: string,
    now: Date,
  ): Promise<(LiveSession & { refreshToken: string }) | null> {
    const next = newRefreshToken();
    const session = await this.sessionModel
      .findOneAndUpdate(
        { refreshTokenHash: hashToken(refreshToken), ...live(now) },
        {
          $set: {
            refreshTokenHash: hashToken(next),
            lastActivityAt: now,
            expiresAt: idleDeadline(now),
          },
        },
        { returnDocument: 'after' },
      )
      .lean()
      .exec();
    if (!session) return null;
    return {
      sessionId: session._id.toString(),
      userId: session.userId,
      tokenVersion: session.tokenVersion,
      refreshToken: next,
    };
  }

  // Revocation also moves expiresAt to now so the TTL index removes the session.
  async revokeByRefreshToken(refreshToken: string, now: Date): Promise<void> {
    await this.sessionModel
      .updateOne(
        { refreshTokenHash: hashToken(refreshToken), revokedAt: null },
        { $set: { revokedAt: now, expiresAt: now } },
      )
      .exec();
  }

  async revokeById(sessionId: string, now: Date): Promise<void> {
    if (!isValidObjectId(sessionId)) return;
    await this.sessionModel
      .updateOne(
        { _id: sessionId, revokedAt: null },
        { $set: { revokedAt: now, expiresAt: now } },
      )
      .exec();
  }
}
