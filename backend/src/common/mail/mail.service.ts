import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createTestAccount,
  createTransport,
  getTestMessageUrl,
  type SentMessageInfo,
  type TestAccount,
  type Transporter,
} from 'nodemailer';

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

// For the HTML part of a mail: user-provided text (names, messages) is never markup.
export const escapeHtml = (value: string): string =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        char
      ]!,
  );

// ACC-02 / GEN-01-b: outgoing email over SMTP.
// - SMTP_HOST set (required in production): mail goes through that server.
// - SMTP_HOST empty in development: mail goes to an Ethereal test inbox (GEN-01-b), created on
//   the first send; each mail's preview link is written to the server log. If Ethereal cannot be
//   reached, the mail is written to the log instead.
// - SMTP_HOST empty in tests: the mail is only written to the log; nothing leaves the process.
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly from: string;
  private readonly transport: Transporter | null;
  private readonly useTestInbox: boolean;
  // One Ethereal account per process; null once Ethereal turned out to be unreachable.
  private testInbox: Promise<Transporter | null> | null = null;
  // Base URL of the frontend, for links in mails (no trailing slash).
  readonly appUrl: string;

  constructor(config: ConfigService) {
    this.from = config.get<string>(
      'MAIL_FROM',
      'Doomigo <no-reply@doomigo.local>',
    );
    this.appUrl = config
      .get<string>('APP_URL', 'http://localhost:3001')
      .replace(/\/+$/, '');
    const host = config.get<string>('SMTP_HOST');
    if (!host) {
      this.transport = null;
      this.useTestInbox =
        config.get<string>('NODE_ENV', 'development') === 'development';
      return;
    }
    this.useTestInbox = false;
    const user = config.get<string>('SMTP_USER');
    this.transport = createTransport({
      host,
      port: Number(config.get('SMTP_PORT', 587)),
      secure: String(config.get('SMTP_SECURE', false)) === 'true',
      ...(user && {
        auth: { user, pass: config.get<string>('SMTP_PASS', '') },
      }),
    });
  }

  async send(mail: OutgoingMail): Promise<void> {
    if (this.transport) {
      await this.transport.sendMail({ from: this.from, ...mail });
      return;
    }

    const testInbox = this.useTestInbox
      ? await this.testInboxTransport()
      : null;
    if (!testInbox) {
      this.logger.log(
        `SMTP is not configured; mail to ${mail.to} not sent.\nSubject: ${mail.subject}\n${mail.text}`,
      );
      return;
    }
    const info = (await testInbox.sendMail({
      from: this.from,
      ...mail,
    })) as SentMessageInfo;
    const preview = this.previewUrl(info);
    this.logger.log(
      `Test inbox: mail to ${mail.to} ("${mail.subject}")${preview ? `: ${preview}` : ''}`,
    );
  }

  private testInboxTransport(): Promise<Transporter | null> {
    this.testInbox ??= this.createTestAccount().then(
      (account) => {
        this.logger.log(
          `Development mail goes to the Ethereal test inbox ${account.user} (https://ethereal.email/login)`,
        );
        return createTransport({
          host: account.smtp.host,
          port: account.smtp.port,
          secure: account.smtp.secure,
          auth: { user: account.user, pass: account.pass },
        });
      },
      (error: unknown) => {
        this.logger.warn(
          `The Ethereal test inbox could not be created, so mails are written to the log: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        return null;
      },
    );
    return this.testInbox;
  }

  // nodemailer's Ethereal helpers, kept as methods so tests can replace them.
  protected createTestAccount(): Promise<TestAccount> {
    return createTestAccount();
  }

  protected previewUrl(info: SentMessageInfo): string | false {
    return getTestMessageUrl(info);
  }
}
