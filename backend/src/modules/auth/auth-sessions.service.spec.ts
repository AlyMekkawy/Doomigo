import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { createHash } from 'node:crypto';
import { Types } from 'mongoose';

import { AuthSessionsService } from './auth-sessions.service';
import { AuthSession } from './schemas/auth-session.schema';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

describe('AuthSessionsService', () => {
  let service: AuthSessionsService;
  const model = {
    create: jest.fn(),
    updateOne: jest.fn(),
    updateMany: jest.fn(),
    findOneAndUpdate: jest.fn(),
  };
  // Mimics a Mongoose query chain ending in exec().
  const query = (value: unknown) => {
    const chain = { lean: () => chain, exec: () => Promise.resolve(value) };
    return chain;
  };
  const now = new Date('2026-11-05T10:00:00Z');
  const thirtyMinutesLater = new Date(now.getTime() + 30 * 60_000);
  const liveFilter = { revokedAt: null, expiresAt: { $gt: now } };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthSessionsService,
        { provide: getModelToken(AuthSession.name), useValue: model },
      ],
    }).compile();

    service = module.get(AuthSessionsService);
  });

  it('stores only a hash of the refresh token with a 30-minute idle deadline', async () => {
    const userId = new Types.ObjectId();
    model.create.mockResolvedValue({ _id: new Types.ObjectId() });

    const { refreshToken } = await service.create(userId, 4, now);

    const stored = model.create.mock.calls[0][0];
    expect(refreshToken.length).toBeGreaterThanOrEqual(43);
    expect(stored.refreshTokenHash).toBe(sha256(refreshToken));
    expect(JSON.stringify(stored)).not.toContain(refreshToken);
    expect(stored).toEqual(
      expect.objectContaining({
        userId,
        tokenVersion: 4,
        lastActivityAt: now,
        expiresAt: thirtyMinutesLater,
        revokedAt: null,
      }),
    );
  });

  it('touch slides only a live session and reports whether it matched', async () => {
    const sid = new Types.ObjectId().toString();
    const uid = new Types.ObjectId().toString();
    model.updateOne.mockReturnValueOnce(query({ matchedCount: 1 }));
    model.updateOne.mockReturnValueOnce(query({ matchedCount: 0 }));

    await expect(service.touch(sid, uid, now)).resolves.toBe(true);
    await expect(service.touch(sid, uid, now)).resolves.toBe(false);

    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: sid, userId: uid, ...liveFilter },
      { $set: { lastActivityAt: now, expiresAt: thirtyMinutesLater } },
    );
  });

  it('touch rejects malformed ids without querying', async () => {
    await expect(service.touch('nope', 'nope', now)).resolves.toBe(false);
    expect(model.updateOne).not.toHaveBeenCalled();
  });

  it('touchByRefreshToken slides a live session found by token hash, without rotating', async () => {
    const session = { _id: new Types.ObjectId(), userId: new Types.ObjectId(), tokenVersion: 2 };
    model.findOneAndUpdate.mockReturnValue(query(session));

    const result = await service.touchByRefreshToken('raw-token', now);

    const [filter, update] = model.findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({ refreshTokenHash: sha256('raw-token'), ...liveFilter });
    expect(update).toEqual({ $set: { lastActivityAt: now, expiresAt: thirtyMinutesLater } });
    expect(result).toEqual({
      sessionId: session._id.toString(),
      userId: session.userId,
      tokenVersion: 2,
    });
  });

  it('touchByRefreshToken returns null for a revoked, expired or unknown token', async () => {
    model.findOneAndUpdate.mockReturnValue(query(null));
    await expect(service.touchByRefreshToken('stale', now)).resolves.toBeNull();
  });

  it('revokeAllForUser revokes every live session of the user', async () => {
    const userId = new Types.ObjectId();
    model.updateMany.mockReturnValue(query({}));

    await service.revokeAllForUser(userId, now);

    expect(model.updateMany).toHaveBeenCalledWith(
      { userId, revokedAt: null },
      { $set: { revokedAt: now, expiresAt: now } },
      { session: undefined },
    );
  });

  it('revocation marks the session revoked and expires it for the TTL index', async () => {
    model.updateOne.mockReturnValue(query({}));

    await service.revokeByRefreshToken('raw', now);

    expect(model.updateOne).toHaveBeenCalledWith(
      { refreshTokenHash: sha256('raw'), revokedAt: null },
      { $set: { revokedAt: now, expiresAt: now } },
    );
  });

  it('rebindAfterPasswordChange ends other sessions and moves this one to the new token version', async () => {
    const userId = new Types.ObjectId();
    const keep = new Types.ObjectId();
    model.updateMany.mockReturnValue(query({}));
    model.updateOne.mockReturnValue(query({}));

    await service.rebindAfterPasswordChange(userId, keep.toString(), 7, now);

    expect(model.updateMany).toHaveBeenCalledWith(
      { userId, _id: { $ne: keep }, revokedAt: null },
      { $set: { revokedAt: now, expiresAt: now } },
    );
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: keep, userId },
      { $set: { tokenVersion: 7 } },
    );
  });
});
