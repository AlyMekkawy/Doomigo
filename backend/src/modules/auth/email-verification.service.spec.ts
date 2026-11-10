import { HttpException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { Types } from 'mongoose';

import { MailService } from '../../common/mail/mail.service';
import {
  EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS,
  EMAIL_VERIFICATION_TTL_HOURS,
} from '../../config/business.constants';
import { AccountStatus } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { EmailVerificationService } from './email-verification.service';

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

const errorOf = async (promise: Promise<unknown>) => {
  const error = (await promise.catch((e: unknown) => e)) as HttpException;
  return {
    status: error.getStatus(),
    body: error.getResponse() as Record<string, unknown>,
  };
};

describe('EmailVerificationService (ACC-02)', () => {
  const usersService = {
    verifyEmail: jest.fn(),
    findEmailVerificationState: jest.fn(),
    replaceEmailVerification: jest.fn(),
  };
  const mailService = { send: jest.fn() };
  const config = {
    get: (key: string, fallback?: unknown) =>
      key === 'APP_URL' ? 'https://app.doomigo.test/' : fallback,
  } as unknown as ConfigService;
  let service: EmailVerificationService;

  const userId = new Types.ObjectId();
  const unverified = (overrides: Record<string, unknown> = {}) => ({
    _id: userId,
    name: 'Jane',
    email: 'jane@example.com',
    status: AccountStatus.ACTIVE,
    emailVerifiedAt: null,
    emailVerification: null,
    ...overrides,
  });
  const sentMail = () =>
    mailService.send.mock.calls[0][0] as {
      to: string;
      text: string;
      html: string;
    };
  const sentToken = () =>
    /verify-email\?token=([A-Za-z0-9_-]+)/.exec(sentMail().text)![1];

  beforeEach(() => {
    jest.resetAllMocks();
    service = new EmailVerificationService(
      usersService as unknown as UsersService,
      mailService as unknown as MailService,
      config,
    );
  });

  describe('create', () => {
    it('returns a random URL-safe token and stores only its SHA-256 hash', () => {
      const now = new Date('2030-01-01T00:00:00Z');
      const a = service.create(now);
      const b = service.create(now);

      expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(a.token).not.toBe(b.token);
      expect(a.record).toEqual({
        tokenHash: sha256(a.token),
        expiresAt: new Date(
          now.getTime() + EMAIL_VERIFICATION_TTL_HOURS * 3_600_000,
        ),
        sentAt: now,
      });
      expect(JSON.stringify(a.record)).not.toContain(a.token);
    });
  });

  describe('sendAfterRegistration', () => {
    it('emails a link to the frontend verification page', async () => {
      mailService.send.mockResolvedValue(undefined);

      await service.sendAfterRegistration(
        { name: 'Jane <b>', email: 'jane@example.com' },
        'tok_123',
      );

      const sent = sentMail();
      expect(sent.to).toBe('jane@example.com');
      expect(sent.text).toContain(
        'https://app.doomigo.test/verify-email?token=tok_123',
      );
      expect(sent.html).toContain(
        'href="https://app.doomigo.test/verify-email?token=tok_123"',
      );
      // The name is escaped in the HTML body.
      expect(sent.html).toContain('Jane &lt;b&gt;');
    });

    it('does not fail the registration when the mail cannot be sent', async () => {
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      mailService.send.mockRejectedValue(new Error('SMTP down'));

      await expect(
        service.sendAfterRegistration(
          { name: 'Jane', email: 'jane@example.com' },
          'tok',
        ),
      ).resolves.toBeUndefined();
      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();
    });
  });

  describe('verify', () => {
    it('verifies by the hash of the token', async () => {
      usersService.verifyEmail.mockResolvedValue(true);

      await service.verify('tok_123');

      expect(usersService.verifyEmail).toHaveBeenCalledWith(
        sha256('tok_123'),
        expect.any(Date),
      );
    });

    it('rejects an unknown, expired or used token with 400 INVALID_VERIFICATION_TOKEN', async () => {
      usersService.verifyEmail.mockResolvedValue(false);

      const { status, body } = await errorOf(service.verify('tok_123'));

      expect(status).toBe(400);
      expect(body.code).toBe('INVALID_VERIFICATION_TOKEN');
    });
  });

  describe('resend', () => {
    it('replaces the pending link after the cooldown and emails the new token', async () => {
      usersService.findEmailVerificationState.mockResolvedValue(unverified());
      usersService.replaceEmailVerification.mockResolvedValue(true);
      mailService.send.mockResolvedValue(undefined);
      const before = Date.now();

      await service.resend(userId.toString());

      const [id, record, resendAfter] = usersService.replaceEmailVerification
        .mock.calls[0] as [Types.ObjectId, { tokenHash: string }, Date];
      const cooldownMs = EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS * 1000;
      expect(id).toBe(userId);
      expect(record.tokenHash).toBe(sha256(sentToken()));
      expect(resendAfter.getTime()).toBeGreaterThanOrEqual(before - cooldownMs);
      expect(resendAfter.getTime()).toBeLessThanOrEqual(
        Date.now() - cooldownMs,
      );
      expect(sentMail().to).toBe('jane@example.com');
    });

    it('answers 409 EMAIL_ALREADY_VERIFIED without sending', async () => {
      usersService.findEmailVerificationState.mockResolvedValue(
        unverified({ emailVerifiedAt: new Date() }),
      );

      const { status, body } = await errorOf(service.resend(userId.toString()));

      expect(status).toBe(409);
      expect(body.code).toBe('EMAIL_ALREADY_VERIFIED');
      expect(usersService.replaceEmailVerification).not.toHaveBeenCalled();
      expect(mailService.send).not.toHaveBeenCalled();
    });

    it('answers 429 VERIFICATION_RECENTLY_SENT with the remaining wait during the cooldown', async () => {
      const sentAt = new Date(Date.now() - 20_000);
      usersService.findEmailVerificationState.mockResolvedValue(
        unverified({
          emailVerification: { tokenHash: 'h', expiresAt: new Date(), sentAt },
        }),
      );
      usersService.replaceEmailVerification.mockResolvedValue(false);

      const { status, body } = await errorOf(service.resend(userId.toString()));

      expect(status).toBe(429);
      expect(body.code).toBe('VERIFICATION_RECENTLY_SENT');
      const { retryAfterSeconds } = body.details as {
        retryAfterSeconds: number;
      };
      expect(retryAfterSeconds).toBeGreaterThanOrEqual(1);
      expect(retryAfterSeconds).toBeLessThanOrEqual(
        EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS - 19,
      );
      expect(mailService.send).not.toHaveBeenCalled();
    });

    it('answers 409 when the email was verified while the resend was in flight', async () => {
      usersService.findEmailVerificationState
        .mockResolvedValueOnce(unverified())
        .mockResolvedValueOnce(unverified({ emailVerifiedAt: new Date() }));
      usersService.replaceEmailVerification.mockResolvedValue(false);

      const { status } = await errorOf(service.resend(userId.toString()));

      expect(status).toBe(409);
      expect(mailService.send).not.toHaveBeenCalled();
    });

    it.each([
      ['a missing account', null],
      ['a suspended account', { status: AccountStatus.SUSPENDED }],
    ])('answers 401 for %s', async (_label, overrides) => {
      usersService.findEmailVerificationState.mockResolvedValue(
        overrides && unverified(overrides),
      );

      const { status } = await errorOf(service.resend(userId.toString()));

      expect(status).toBe(401);
      expect(mailService.send).not.toHaveBeenCalled();
    });
  });
});
