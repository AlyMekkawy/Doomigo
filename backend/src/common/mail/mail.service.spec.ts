import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { MailService } from './mail.service';

const config = (values: Record<string, unknown>) =>
  ({
    get: (key: string, fallback?: unknown) => values[key] ?? fallback,
  }) as unknown as ConfigService;

const mail = {
  to: 'jane@example.com',
  subject: 'Verify your email',
  text: 'Open https://app.test/verify-email?token=abc',
};

describe('MailService (ACC-02)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('logs the mail instead of sending it when SMTP is not configured (tests)', async () => {
    const logSpy = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    const accountSpy = jest.spyOn(
      MailService.prototype as unknown as { createTestAccount: () => unknown },
      'createTestAccount',
    );
    const service = new MailService(
      config({ SMTP_HOST: '', NODE_ENV: 'test' }),
    );

    await service.send(mail);

    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('https://app.test/verify-email?token=abc'),
    );
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('jane@example.com'),
    );
    // Tests never reach out to Ethereal.
    expect(accountSpy).not.toHaveBeenCalled();
  });

  // GEN-01-b: in development, without SMTP_HOST, mail goes to an Ethereal test inbox.
  describe('test inbox in development (GEN-01-b)', () => {
    type Hooks = {
      createTestAccount: () => Promise<unknown>;
      previewUrl: (info: unknown) => string | false;
    };
    const hooks = MailService.prototype as unknown as Hooks;
    const account = {
      user: 'dev@ethereal.email',
      pass: 'pw',
      smtp: { host: 'smtp.ethereal.email', port: 587, secure: false },
    };

    const devService = () =>
      new MailService(config({ SMTP_HOST: '', NODE_ENV: 'development' }));

    it('creates one Ethereal account, sends through it and logs each preview link', async () => {
      const accountSpy = jest
        .spyOn(hooks, 'createTestAccount')
        .mockResolvedValue(account);
      jest
        .spyOn(hooks, 'previewUrl')
        .mockReturnValueOnce('https://ethereal.email/message/one')
        .mockReturnValueOnce('https://ethereal.email/message/two');
      const sendMail = jest.fn().mockResolvedValue({ messageId: 'x' });
      const nodemailer =
        jest.requireActual<typeof import('nodemailer')>('nodemailer');
      const transportSpy = jest
        .spyOn(nodemailer, 'createTransport')
        .mockReturnValue({ sendMail } as never);
      const logSpy = jest
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined);
      const service = devService();

      await Promise.all([service.send(mail), service.send(mail)]);

      expect(accountSpy).toHaveBeenCalledTimes(1);
      expect(sendMail).toHaveBeenCalledTimes(2);
      expect(sendMail).toHaveBeenCalledWith({
        from: 'Doomigo <no-reply@doomigo.local>',
        ...mail,
      });
      expect(transportSpy).toHaveBeenCalledTimes(1);
      expect(transportSpy).toHaveBeenCalledWith({
        host: 'smtp.ethereal.email',
        port: 587,
        secure: false,
        auth: { user: 'dev@ethereal.email', pass: 'pw' },
      });
      const logged = logSpy.mock.calls.map(([message]) => String(message));
      expect(logged).toEqual(
        expect.arrayContaining([
          expect.stringContaining('https://ethereal.email/message/one'),
          expect.stringContaining('https://ethereal.email/message/two'),
        ]),
      );
    });

    it('falls back to the log, once, when Ethereal cannot be reached', async () => {
      const accountSpy = jest
        .spyOn(hooks, 'createTestAccount')
        .mockRejectedValue(new Error('offline'));
      const warnSpy = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      const logSpy = jest
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined);
      const service = devService();

      await service.send(mail);
      await service.send(mail);

      expect(accountSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('offline'));
      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining('https://app.test/verify-email?token=abc'),
      );
    });

    it('never uses Ethereal when SMTP_HOST is set', async () => {
      const accountSpy = jest.spyOn(hooks, 'createTestAccount');
      const service = new MailService(
        config({ SMTP_HOST: 'smtp.example.test', NODE_ENV: 'development' }),
      );
      const transport = (
        service as unknown as {
          transport: { sendMail: (m: unknown) => Promise<unknown> };
        }
      ).transport;
      jest.spyOn(transport, 'sendMail').mockResolvedValue({ messageId: '1' });

      await service.send(mail);

      expect(accountSpy).not.toHaveBeenCalled();
    });
  });

  it('exposes APP_URL without a trailing slash for links in mails', () => {
    expect(
      new MailService(config({ APP_URL: 'https://app.test//' })).appUrl,
    ).toBe('https://app.test');
    expect(new MailService(config({})).appUrl).toBe('http://localhost:3001');
  });

  it('sends through SMTP with the configured sender when SMTP_HOST is set', async () => {
    const service = new MailService(
      config({
        SMTP_HOST: 'smtp.example.test',
        SMTP_PORT: 2525,
        SMTP_USER: 'user',
        SMTP_PASS: 'secret-pass',
        MAIL_FROM: 'Doomigo <no-reply@doomigo.test>',
      }),
    );
    const transport = (
      service as unknown as {
        transport: {
          sendMail: (m: unknown) => Promise<unknown>;
          options: Record<string, unknown>;
        };
      }
    ).transport;
    const sendSpy = jest
      .spyOn(transport, 'sendMail')
      .mockResolvedValue({ messageId: '1' });
    const logSpy = jest.spyOn(Logger.prototype, 'log');

    await service.send(mail);

    expect(sendSpy).toHaveBeenCalledWith({
      from: 'Doomigo <no-reply@doomigo.test>',
      ...mail,
    });
    expect(transport.options).toEqual(
      expect.objectContaining({
        host: 'smtp.example.test',
        port: 2525,
        secure: false,
        auth: { user: 'user', pass: 'secret-pass' },
      }),
    );
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('propagates SMTP failures to the caller', async () => {
    const service = new MailService(config({ SMTP_HOST: 'smtp.example.test' }));
    const transport = (
      service as unknown as {
        transport: { sendMail: (m: unknown) => Promise<unknown> };
      }
    ).transport;
    jest.spyOn(transport, 'sendMail').mockRejectedValue(new Error('down'));

    await expect(service.send(mail)).rejects.toThrow('down');
  });
});
