import { HttpException, Logger } from '@nestjs/common';
import { compare } from 'bcryptjs';
import { createHash } from 'node:crypto';
import { Types } from 'mongoose';

import { MailService } from '../../common/mail/mail.service';
import { PASSWORD_RESET_TOKEN_TTL_MINUTES } from '../../config/business.constants';
import { UsersService } from '../users/users.service';
import { AuthSessionsService } from './auth-sessions.service';
import { PasswordResetService } from './password-reset.service';

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

describe('PasswordResetService (ACC-07)', () => {
  const usersService = {
    findForPasswordResetRequest: jest.fn(),
    replacePasswordReset: jest.fn(),
    consumePasswordReset: jest.fn(),
  };
  const authSessions = { revokeAllForUser: jest.fn() };
  const mailService = { send: jest.fn(), appUrl: 'https://app.doomigo.test' };
  let service: PasswordResetService;

  const userId = new Types.ObjectId();
  const user = { _id: userId, name: 'Jane <b>', email: 'jane@example.com' };
  const sentMail = () =>
    mailService.send.mock.calls[0][0] as { to: string; text: string; html: string };
  const sentToken = () =>
    /\/reset-password\?token=([A-Za-z0-9_-]+)/.exec(sentMail().text)![1];
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  beforeEach(() => {
    jest.resetAllMocks();
    mailService.send.mockResolvedValue(undefined);
    service = new PasswordResetService(
      usersService as unknown as UsersService,
      authSessions as unknown as AuthSessionsService,
      mailService as unknown as MailService,
    );
  });

  describe('request', () => {
    it('stores only the token hash with a 30-minute expiry and emails the link', async () => {
      usersService.findForPasswordResetRequest.mockResolvedValue(user);
      usersService.replacePasswordReset.mockResolvedValue(true);
      const before = Date.now();

      await service.request('jane@example.com');

      const [id, record] = usersService.replacePasswordReset.mock.calls[0];
      expect(id).toBe(userId);
      const token = sentToken();
      expect(record.tokenHash).toBe(sha256(token));
      expect(record.tokenHash).not.toBe(token);
      const ttl = record.expiresAt.getTime() - record.sentAt.getTime();
      expect(ttl).toBe(PASSWORD_RESET_TOKEN_TTL_MINUTES * 60_000);
      expect(record.sentAt.getTime()).toBeGreaterThanOrEqual(before);

      const mail = sentMail();
      expect(mail.to).toBe('jane@example.com');
      expect(mail.text).toContain(`https://app.doomigo.test/reset-password?token=${token}`);
      expect(mail.text).toContain('30 minutes');
      expect(mail.html).toContain('Jane &lt;b&gt;');
      expect(mail.html).not.toContain('<b>');
    });

    it('issues a different token on every request', async () => {
      usersService.findForPasswordResetRequest.mockResolvedValue(user);
      usersService.replacePasswordReset.mockResolvedValue(true);

      await service.request('jane@example.com');
      await service.request('jane@example.com');

      const [first, second] = usersService.replacePasswordReset.mock.calls.map(
        ([, record]) => record.tokenHash,
      );
      expect(first).not.toBe(second);
    });

    it('does nothing, without error, for an unknown or inactive email', async () => {
      usersService.findForPasswordResetRequest.mockResolvedValue(null);

      await expect(service.request('nobody@example.com')).resolves.toBeUndefined();

      expect(usersService.replacePasswordReset).not.toHaveBeenCalled();
      expect(mailService.send).not.toHaveBeenCalled();
    });

    it('sends nothing when the account became inactive before the link was stored', async () => {
      usersService.findForPasswordResetRequest.mockResolvedValue(user);
      usersService.replacePasswordReset.mockResolvedValue(false);

      await service.request('jane@example.com');

      expect(mailService.send).not.toHaveBeenCalled();
    });

    it('does not wait for the mail and swallows mail failures', async () => {
      usersService.findForPasswordResetRequest.mockResolvedValue(user);
      usersService.replacePasswordReset.mockResolvedValue(true);
      const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      mailService.send.mockReturnValue(new Promise(() => undefined)); // never settles

      await expect(service.request('jane@example.com')).resolves.toBeUndefined();

      mailService.send.mockRejectedValueOnce(new Error('SMTP down'));
      await expect(service.request('jane@example.com')).resolves.toBeUndefined();
      await flush();
      expect(logged).toHaveBeenCalledTimes(1);
      logged.mockRestore();
    });
  });

  describe('reset', () => {
    it('hashes the new password, consumes the token hash and revokes every session', async () => {
      usersService.consumePasswordReset.mockResolvedValue(userId);

      await service.reset('the-token', 'brandnew42');

      const [tokenHash, passwordHash, now] =
        usersService.consumePasswordReset.mock.calls[0];
      expect(tokenHash).toBe(sha256('the-token'));
      expect(await compare('brandnew42', passwordHash)).toBe(true);
      expect(authSessions.revokeAllForUser).toHaveBeenCalledWith(userId, now);
    });

    it('rejects an unknown, expired, replaced or used token with INVALID_PASSWORD_RESET_TOKEN', async () => {
      usersService.consumePasswordReset.mockResolvedValue(null);

      const error = (await service
        .reset('the-token', 'brandnew42')
        .catch((e: unknown) => e)) as HttpException;

      expect(error.getStatus()).toBe(400);
      expect(error.getResponse()).toMatchObject({
        code: 'INVALID_PASSWORD_RESET_TOKEN',
      });
      expect(authSessions.revokeAllForUser).not.toHaveBeenCalled();
    });
  });
});
