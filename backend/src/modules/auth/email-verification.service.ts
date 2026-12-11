import { HttpException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { Types } from 'mongoose';

import { MailService, escapeHtml } from '../../common/mail/mail.service';
import {
  EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS,
  EMAIL_VERIFICATION_TTL_HOURS,
} from '../../config/business.constants';
import { AccountStatus } from '../users/users.enums';
import { EmailVerificationRecord, UsersService } from '../users/users.service';
import { hashToken } from './auth-sessions.service';
import {
  emailAlreadyVerified,
  invalidVerificationToken,
  unauthenticated,
  verificationRecentlySent,
} from './auth.errors';

const COOLDOWN_MS = EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS * 1000;

export interface NewEmailVerification {
  token: string; // goes only into the emailed link
  record: EmailVerificationRecord; // stored on the account
}

// ACC-02: the verification link emailed after registration, and verifying it.
@Injectable()
export class EmailVerificationService {
  private readonly logger = new Logger(EmailVerificationService.name);
  private readonly appUrl: string;

  constructor(
    private readonly usersService: UsersService,
    private readonly mailService: MailService,
    config: ConfigService,
  ) {
    this.appUrl = config
      .get<string>('APP_URL', 'http://localhost:3001')
      .replace(/\/+$/, '');
  }

  create(now: Date): NewEmailVerification {
    const token = randomBytes(32).toString('base64url');
    return {
      token,
      record: {
        tokenHash: hashToken(token),
        expiresAt: new Date(
          now.getTime() + EMAIL_VERIFICATION_TTL_HOURS * 3_600_000,
        ),
        sentAt: now,
      },
    };
  }

  // After registration. A mail failure does not undo the sign-up: the account exists
  // and the user can ask for a new link from the resend endpoint.
  async sendAfterRegistration(
    user: { name: string; email: string },
    token: string,
  ): Promise<void> {
    try {
      await this.sendLink(user, token);
    } catch (error) {
      this.logger.error(
        `Could not send the verification email to ${user.email}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  async verify(token: string): Promise<void> {
    if (!(await this.usersService.verifyEmail(hashToken(token), new Date()))) {
      throw invalidVerificationToken();
    }
  }

  // A new link replaces the previous one, at most once per cooldown.
  async resend(userId: string): Promise<void> {
    const now = new Date();
    const state = await this.usersService.findEmailVerificationState(userId);
    if (!state || state.status !== AccountStatus.ACTIVE)
      throw unauthenticated();
    if (state.emailVerifiedAt) throw emailAlreadyVerified();

    const { token, record } = this.create(now);
    const replaced = await this.usersService.replaceEmailVerification(
      state._id,
      record,
      new Date(now.getTime() - COOLDOWN_MS),
    );
    if (!replaced) await this.explainRejectedResend(state._id, now);

    await this.sendLink(state, token);
  }

  // Signed out (just registered): unknown, verified, suspended and cooling-down emails must all look
  // the same, so nothing is awaited or reported back.
  async resendByEmail(email: string): Promise<void> {
    const user = await this.usersService.findByEmailForLogin(email);
    if (!user) return;
    this.resend(user._id.toString()).catch((error: unknown) => {
      if (error instanceof HttpException) return; // verified, suspended or still cooling down
      this.logger.error(
        `Could not resend the verification email to ${email}`,
        error instanceof Error ? error.stack : String(error),
      );
    });
  }

  // The conditional update matched nothing: verified meanwhile, or still cooling down.
  private async explainRejectedResend(
    userId: Types.ObjectId,
    now: Date,
  ): Promise<never> {
    const state = await this.usersService.findEmailVerificationState(userId);
    if (!state || state.status !== AccountStatus.ACTIVE)
      throw unauthenticated();
    if (state.emailVerifiedAt) throw emailAlreadyVerified();
    const sentAt = state.emailVerification?.sentAt?.getTime() ?? now.getTime();
    const waitMs = sentAt + COOLDOWN_MS - now.getTime();
    throw verificationRecentlySent(Math.max(1, Math.ceil(waitMs / 1000)));
  }

  private async sendLink(
    user: { name: string; email: string },
    token: string,
  ): Promise<void> {
    const link = `${this.appUrl}/verify-email?token=${token}`;
    await this.mailService.send({
      to: user.email,
      subject: 'Verify your Doomigo email address',
      text: [
        `Hi ${user.name},`,
        '',
        'Please confirm your email address to start booking flights and hotels:',
        link,
        '',
        `This link expires in ${EMAIL_VERIFICATION_TTL_HOURS} hours. If you did not create a Doomigo account, you can ignore this email.`,
      ].join('\n'),
      html: [
        `<p>Hi ${escapeHtml(user.name)},</p>`,
        '<p>Please confirm your email address to start booking flights and hotels:</p>',
        `<p><a href="${link}">Verify my email address</a></p>`,
        `<p>This link expires in ${EMAIL_VERIFICATION_TTL_HOURS} hours. If you did not create a Doomigo account, you can ignore this email.</p>`,
      ].join('\n'),
    });
  }
}
