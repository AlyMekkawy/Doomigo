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

  it('logs the mail instead of sending it when SMTP is not configured', async () => {
    const logSpy = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    const service = new MailService(config({ SMTP_HOST: '' }));

    await service.send(mail);

    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('https://app.test/verify-email?token=abc'),
    );
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('jane@example.com'),
    );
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
