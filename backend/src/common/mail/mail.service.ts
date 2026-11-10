import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

// ACC-02: outgoing email over SMTP. Without SMTP_HOST (development and tests), the
// mail is written to the server log instead, so links can still be followed by hand.
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly from: string;
  private readonly transport: Transporter | null;

  constructor(config: ConfigService) {
    this.from = config.get<string>(
      'MAIL_FROM',
      'Doomigo <no-reply@doomigo.local>',
    );
    const host = config.get<string>('SMTP_HOST');
    if (!host) {
      this.transport = null;
      return;
    }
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
    if (!this.transport) {
      this.logger.log(
        `SMTP is not configured; mail to ${mail.to} not sent.\nSubject: ${mail.subject}\n${mail.text}`,
      );
      return;
    }
    await this.transport.sendMail({ from: this.from, ...mail });
  }
}
