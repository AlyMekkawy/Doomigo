import { Injectable, Logger } from '@nestjs/common';
import { hash } from 'bcryptjs';
import { randomBytes } from 'node:crypto';

import { MailService, escapeHtml } from '../../common/mail/mail.service';
import {
  PASSWORD_HASH_ROUNDS,
  PASSWORD_RESET_PATH,
  PASSWORD_RESET_TOKEN_BYTES,
  PASSWORD_RESET_TOKEN_TTL_MINUTES,
} from '../../config/business.constants';
import { PasswordResetRecord, UsersService } from '../users/users.service';
import { AuthSessionsService, hashToken } from './auth-sessions.service';
import { invalidPasswordResetToken } from './auth.errors';

export interface NewPasswordReset {
  token: string; // goes only into the emailed link
  record: PasswordResetRecord; // stored on the account
}

// ACC-07: "forgot password". A user asks for a reset link by email; the link works once,
// for 30 minutes, and only until a newer link is requested. The request endpoint answers the
// same way whether or not the email belongs to an account.
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly authSessions: AuthSessionsService,
    private readonly mailService: MailService,
  ) {}

  create(now: Date): NewPasswordReset {
    const token = randomBytes(PASSWORD_RESET_TOKEN_BYTES).toString('base64url');
    return {
      token,
      record: {
        tokenHash: hashToken(token),
        expiresAt: new Date(
          now.getTime() + PASSWORD_RESET_TOKEN_TTL_MINUTES * 60_000,
        ),
        sentAt: now,
      },
    };
  }

  // Never throws for an unknown, suspended or deactivated account: the caller always gives
  // the same answer. The mail is sent without being awaited and its failures are only
  // logged, so neither the response nor its timing depends on SMTP or on the account existing.
  async request(email: string): Promise<void> {
    const user = await this.usersService.findForPasswordResetRequest(email);
    if (!user) return;

    const { token, record } = this.create(new Date());
    if (!(await this.usersService.replacePasswordReset(user._id, record))) {
      return; // suspended or deactivated meanwhile
    }

    this.sendLink(user, token).catch((error: unknown) =>
      this.logger.error(
        `Could not send the password reset email to ${user.email}`,
        error instanceof Error ? error.stack : String(error),
      ),
    );
  }

  // Sets the new password and logs the account out everywhere. No session is started: the
  // user logs in with the new password, so a leaked link alone never yields a session.
  async reset(token: string, newPassword: string): Promise<void> {
    const passwordHash = await hash(newPassword, PASSWORD_HASH_ROUNDS);
    const now = new Date();
    const userId = await this.usersService.consumePasswordReset(
      hashToken(token),
      passwordHash,
      now,
    );
    if (!userId) throw invalidPasswordResetToken();
    await this.authSessions.revokeAllForUser(userId, now);
  }

  private async sendLink(
    user: { name: string; email: string },
    token: string,
  ): Promise<void> {
    const link = `${this.mailService.appUrl}${PASSWORD_RESET_PATH}?token=${token}`;
    const expiry = `This link expires in ${PASSWORD_RESET_TOKEN_TTL_MINUTES} minutes and can be used once. If you did not ask to reset your password, you can ignore this email; your password stays the same.`;
    await this.mailService.send({
      to: user.email,
      subject: 'Reset your Doomigo password',
      text: [
        `Hi ${user.name},`,
        '',
        'We received a request to reset your Doomigo password. Choose a new one here:',
        link,
        '',
        expiry,
      ].join('\n'),
      html: [
        `<p>Hi ${escapeHtml(user.name)},</p>`,
        '<p>We received a request to reset your Doomigo password. Choose a new one here:</p>',
        `<p><a href="${link}">Reset my password</a></p>`,
        `<p>${expiry}</p>`,
      ].join('\n'),
    });
  }
}
