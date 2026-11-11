import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { compare, hash } from 'bcryptjs';
import { ClientSession, Types } from 'mongoose';

import { Role } from '../../common/enums/shared.enums';
import {
  LOCKOUT_MINUTES,
  PASSWORD_HASH_ROUNDS,
} from '../../config/business.constants';
import { AccountStatus } from '../users/users.enums';
import type { UserDocument } from '../users/schemas/user.schema';
import {
  AccountStatusChangeResult,
  AuthUser,
  CreateModeratorInput,
  UsersService,
} from '../users/users.service';
import { AuthSessionsService } from './auth-sessions.service';
import { passwordChangeExpired, sessionExpired } from './auth.errors';
import {
  PASSWORD_CHANGE_AUDIENCE,
  PasswordChangeClaims,
  signAccessToken,
  signPasswordChangeToken,
} from './auth.tokens';
import { ChangePasswordDto } from './dto/change-password.dto';
import { EmailVerificationService } from './email-verification.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import type { AuthenticatedUser } from './guards/jwt-auth.guard';
import { generateTemporaryPassword } from './temporary-password';

export type { JwtClaims } from './auth.tokens';

export interface RegisteredUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  termsAcceptedAt: Date;
  createdAt: Date;
  emailVerified: boolean; // ACC-02: always false; the verification link is emailed
}

export interface LoggedInUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  emailVerified: boolean; // ACC-02: booking requires a verified email
}

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
}

// Correct credentials either start a session, or (ACC-07a) only allow a forced password change.
export type LoginResult =
  | { kind: 'SESSION'; user: LoggedInUser; tokens: SessionTokens }
  | { kind: 'PASSWORD_CHANGE_REQUIRED'; changeToken: string };

export interface AdminPasswordReset {
  userId: Types.ObjectId;
  targetRole: Role;
  temporaryPassword: string;
}

// ACC-13: what the admin sends for a new moderator; the password is hashed here and
// never stored, returned or logged in plain text.
export type ModeratorAccountInput = Omit<
  CreateModeratorInput,
  'passwordHash'
> & {
  temporaryPassword: string;
};

// ACC-16 / ACC-15: result of an admin suspension or reactivation.
export interface AccountStatusChange {
  userId: Types.ObjectId;
  targetRole: Role;
}

const INVALID_CREDENTIALS = 'Invalid email or password';

const invalidCredentials = () =>
  new UnauthorizedException({
    statusCode: HttpStatus.UNAUTHORIZED,
    code: 'UNAUTHENTICATED',
    message: INVALID_CREDENTIALS,
  });

const accountLocked = (lockedUntil: Date) =>
  new HttpException(
    {
      statusCode: HttpStatus.LOCKED,
      code: 'ACCOUNT_LOCKED',
      message: `Too many failed login attempts. Try again in ${LOCKOUT_MINUTES} minutes.`,
      details: { lockedUntil },
    },
    HttpStatus.LOCKED,
  );

const accountSuspended = () =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'ACCOUNT_SUSPENDED',
    message: 'Account suspended',
  });

const userNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'User not found',
  });

const adminTargetForbidden = () =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'FORBIDDEN',
    message: 'Administrator passwords cannot be reset here',
  });

const suspendTargetForbidden = () =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'FORBIDDEN',
    message: 'Administrator accounts cannot be suspended or reactivated',
  });

const invalidStateTransition = (message: string) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'INVALID_STATE_TRANSITION',
    message,
  });

// Same shape as DTO validation errors, so the frontend shows it inline on the field.
const fieldError = (field: string, message: string) =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    details: { [field]: [message] },
  });

const sameAsTemporaryPassword = () =>
  fieldError(
    'newPassword',
    'New password must be different from the temporary password',
  );

@Injectable()
export class AuthService {
  // Compared against when no usable account exists, so response time does not reveal it.
  private readonly dummyHash = hash(
    'dummy-password-for-timing',
    PASSWORD_HASH_ROUNDS,
  );

  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly sessions: AuthSessionsService,
    private readonly emailVerification: EmailVerificationService,
  ) {}

  // ACC-01. RegisterDto guarantees acceptedTerms === true; the acceptance time is stored per user.
  // ACC-02: the account starts unverified and a verification link is emailed.
  async register(dto: RegisterDto): Promise<RegisteredUser> {
    const passwordHash = await hash(dto.password, PASSWORD_HASH_ROUNDS);
    const now = new Date();
    const verification = this.emailVerification.create(now);
    const user = await this.usersService.createTraveler({
      name: dto.name,
      email: dto.email,
      passwordHash,
      termsAcceptedAt: now,
      emailVerification: verification.record,
    });
    await this.emailVerification.sendAfterRegistration(user, verification.token);

    return {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
      termsAcceptedAt: user.termsConsent!.acceptedAt,
      createdAt: (user as unknown as { createdAt: Date }).createdAt,
      emailVerified: false,
    };
  }

  // ACC-05 login, ACC-06 lockout. Shared by travelers, admins and moderators.
  async login(dto: LoginDto): Promise<LoginResult> {
    const now = new Date();
    const user = await this.usersService.findByEmailForLogin(dto.email);

    // Unknown and deactivated (soft-deleted) accounts look identical to a wrong password.
    if (!user || user.status === AccountStatus.DEACTIVATED) {
      await compare(dto.password, await this.dummyHash);
      throw invalidCredentials();
    }

    if (user.lockedUntil && user.lockedUntil > now) {
      throw accountLocked(user.lockedUntil);
    }

    // ACC-05: the attempt is counted before the password is checked, so parallel guesses
    // cannot get past the limit.
    const reservation = await this.usersService.reserveLoginAttempt(
      user._id,
      now,
    );
    if (!reservation.reserved) throw accountLocked(reservation.lockedUntil);

    if (!(await compare(dto.password, user.passwordHash))) {
      const result = await this.usersService.recordFailedLogin(
        user._id,
        reservation.attempt,
        now,
      );
      throw result.locked
        ? accountLocked(result.lockedUntil)
        : invalidCredentials();
    }

    // The correct password releases the reserved attempt. A suspended account is not logged in,
    // so its last-login time stays as it was.
    const suspended = user.status === AccountStatus.SUSPENDED;
    const unlocked = await this.usersService.recordSuccessfulLogin(
      user._id,
      now,
      {
        markLogin: !suspended,
      },
    );
    // A concurrent request locked the account while this password was being checked.
    if (!unlocked)
      throw accountLocked(await this.usersService.findLockEnd(user._id, now));

    // Only revealed once the credentials are proven correct.
    if (suspended) throw accountSuspended();

    // ACC-07a: a temporary password never yields a session, only a change token.
    if (user.mustChangePassword) {
      return {
        kind: 'PASSWORD_CHANGE_REQUIRED',
        changeToken: await signPasswordChangeToken(this.jwtService, user),
      };
    }

    return { kind: 'SESSION', ...(await this.startSession(user, now)) };
  }

  // ACC-07a: replaces the temporary password and starts a normal session.
  async completePasswordReset(
    changeToken: string | undefined,
    newPassword: string,
  ): Promise<{ user: LoggedInUser; tokens: SessionTokens }> {
    const claims = changeToken
      ? await this.verifyChangeToken(changeToken)
      : null;
    if (!claims) throw passwordChangeExpired();

    const user = await this.usersService.findForPasswordChange(claims.sub);
    if (
      !user ||
      user.status !== AccountStatus.ACTIVE ||
      !user.mustChangePassword ||
      user.tokenVersion !== claims.tv
    ) {
      throw passwordChangeExpired();
    }

    if (await compare(newPassword, user.passwordHash)) {
      throw sameAsTemporaryPassword();
    }

    const now = new Date();
    const changed = await this.usersService.completePasswordChange(
      claims.sub,
      claims.tv,
      await hash(newPassword, PASSWORD_HASH_ROUNDS),
      now,
    );
    // Someone else used this token (or a new reset happened) in the meantime.
    if (!changed) throw passwordChangeExpired();

    return this.startSession({ ...user, tokenVersion: claims.tv + 1 }, now);
  }

  // ACC-08: a logged-in user changes their password after re-entering the current one.
  // Wrong current passwords share the ACC-06 lockout counter with login; the lock logs
  // the user out everywhere. On success the current session continues on the new
  // tokenVersion and every other session ends. Returns the new access token.
  async changePassword(
    current: AuthenticatedUser,
    dto: ChangePasswordDto,
  ): Promise<{ accessToken: string }> {
    const now = new Date();
    const user = await this.usersService.findForPasswordChange(current.id);
    if (!user || user.status !== AccountStatus.ACTIVE) throw sessionExpired();

    if (user.lockedUntil && user.lockedUntil > now) {
      throw accountLocked(user.lockedUntil);
    }

    // ACC-05: counted before the check, exactly as on login.
    const reservation = await this.usersService.reserveLoginAttempt(
      user._id,
      now,
    );
    if (!reservation.reserved) {
      await this.sessions.revokeAllForUser(user._id, now);
      throw accountLocked(reservation.lockedUntil);
    }

    if (!(await compare(dto.currentPassword, user.passwordHash))) {
      const result = await this.usersService.recordFailedLogin(
        user._id,
        reservation.attempt,
        now,
      );
      if (result.locked) {
        await this.sessions.revokeAllForUser(user._id, now);
        throw accountLocked(result.lockedUntil);
      }
      throw fieldError('currentPassword', 'Current password is incorrect');
    }

    // The correct password releases the reserved attempt, unless a parallel wrong guess
    // locked the account meanwhile.
    if (
      !(await this.usersService.recordSuccessfulLogin(user._id, now, {
        markLogin: false,
      }))
    ) {
      await this.sessions.revokeAllForUser(user._id, now);
      throw accountLocked(await this.usersService.findLockEnd(user._id, now));
    }

    if (await compare(dto.newPassword, user.passwordHash)) {
      throw fieldError(
        'newPassword',
        'New password must be different from the current password',
      );
    }

    const changed = await this.usersService.changePassword(
      current.id,
      user.tokenVersion,
      await hash(dto.newPassword, PASSWORD_HASH_ROUNDS),
      now,
    );
    // A concurrent change or admin reset already moved the account on.
    if (!changed) throw sessionExpired();

    const tokenVersion = user.tokenVersion + 1;
    await this.sessions.rebindAfterPasswordChange(
      user._id,
      current.sessionId,
      tokenVersion,
      now,
    );
    return {
      accessToken: await signAccessToken(
        this.jwtService,
        { ...user, tokenVersion },
        current.sessionId,
      ),
    };
  }

  // ACC-07a: issues a temporary password for a traveler or moderator and logs them
  // out everywhere. The caller (administration) records the audit entry.
  // `session`: the caller's transaction, so the change and its audit entry commit together.
  async adminResetPassword(
    targetId: string,
    session?: ClientSession,
  ): Promise<AdminPasswordReset> {
    const temporaryPassword = generateTemporaryPassword();
    const result = await this.usersService.adminResetPassword(
      targetId,
      await hash(temporaryPassword, PASSWORD_HASH_ROUNDS),
      session,
    );

    if (result.outcome === 'NOT_FOUND') throw userNotFound();
    if (result.outcome === 'FORBIDDEN_TARGET') throw adminTargetForbidden();

    await this.sessions.revokeAllForUser(result.userId, new Date(), session);
    return {
      userId: result.userId,
      targetRole: result.role,
      temporaryPassword,
    };
  }

  // ACC-13: creates a moderator account with the admin's temporary password, hashed the
  // same way as every other password. The caller (administration) records the audit entry.
  // `session`: the caller's transaction, so the account and its audit entry commit together.
  async adminCreateModerator(
    input: ModeratorAccountInput,
    session?: ClientSession,
  ): Promise<UserDocument> {
    const { temporaryPassword, ...account } = input;
    return this.usersService.createModerator(
      {
        ...account,
        passwordHash: await hash(temporaryPassword, PASSWORD_HASH_ROUNDS),
      },
      session,
    );
  }

  // ACC-16 / ACC-15: suspends a traveler or moderator and logs them out everywhere.
  // The caller (administration) records the audit entry and sends the notification.
  async adminSuspend(
    targetId: string,
    session?: ClientSession,
  ): Promise<AccountStatusChange> {
    const change = this.statusChanged(
      await this.usersService.suspendAccount(targetId, session),
      'Account is already suspended',
    );
    await this.sessions.revokeAllForUser(change.userId, new Date(), session);
    return change;
  }

  // ACC-16 / ACC-15: lets a suspended traveler or moderator log in again. Sessions from
  // before the suspension stay dead (revoked, and their tokenVersion no longer matches).
  async adminReactivate(
    targetId: string,
    session?: ClientSession,
  ): Promise<AccountStatusChange> {
    return this.statusChanged(
      await this.usersService.reactivateAccount(targetId, session),
      'Account is not suspended',
    );
  }

  private statusChanged(
    result: AccountStatusChangeResult,
    invalidStateMessage: string,
  ): AccountStatusChange {
    switch (result.outcome) {
      case 'CHANGED':
        return { userId: result.userId, targetRole: result.role };
      case 'NOT_FOUND':
        throw userNotFound();
      case 'FORBIDDEN_TARGET':
        throw suspendTargetForbidden();
      case 'INVALID_STATE':
        throw invalidStateTransition(invalidStateMessage);
    }
  }

  // Revokes the current device's session only. Never fails: logging out of an
  // already expired or unknown session is still a successful logout.
  async logout(
    refreshToken: string | undefined,
    accessToken: string | undefined,
  ): Promise<void> {
    const now = new Date();
    if (refreshToken) {
      await this.sessions.revokeByRefreshToken(refreshToken, now);
    }
    const sid = accessToken ? this.sessionIdFrom(accessToken) : null;
    if (sid) {
      await this.sessions.revokeById(sid, now);
    }
  }

  private async startSession(
    user: Pick<
      AuthUser,
      '_id' | 'name' | 'email' | 'role' | 'tokenVersion' | 'emailVerifiedAt'
    >,
    now: Date,
  ): Promise<{ user: LoggedInUser; tokens: SessionTokens }> {
    const { sessionId, refreshToken } = await this.sessions.create(
      user._id,
      user.tokenVersion,
      now,
    );
    return {
      user: toLoggedInUser(user),
      tokens: {
        accessToken: await signAccessToken(this.jwtService, user, sessionId),
        refreshToken,
      },
    };
  }

  private async verifyChangeToken(
    token: string,
  ): Promise<PasswordChangeClaims | null> {
    try {
      const claims = await this.jwtService.verifyAsync<PasswordChangeClaims>(
        token,
        { audience: PASSWORD_CHANGE_AUDIENCE },
      );
      return typeof claims.sub === 'string' && typeof claims.tv === 'number'
        ? claims
        : null;
    } catch {
      return null;
    }
  }

  private sessionIdFrom(accessToken: string): string | null {
    try {
      const claims = this.jwtService.verify<{ sid?: unknown }>(accessToken, {
        ignoreExpiration: true,
      });
      return typeof claims.sid === 'string' ? claims.sid : null;
    } catch {
      return null;
    }
  }
}

export const toLoggedInUser = (
  user: Pick<AuthUser, '_id' | 'name' | 'email' | 'role' | 'emailVerifiedAt'>,
): LoggedInUser => ({
  id: user._id.toString(),
  name: user.name,
  email: user.email,
  role: user.role,
  emailVerified: Boolean(user.emailVerifiedAt),
});
