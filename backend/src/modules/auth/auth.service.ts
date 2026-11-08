import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { compare, hash } from 'bcryptjs';
import { Types } from 'mongoose';

import { Role } from '../../common/enums/shared.enums';
import {
  LOCKOUT_MINUTES,
  PASSWORD_HASH_ROUNDS,
} from '../../config/business.constants';
import { AccountStatus } from '../users/users.enums';
import { AuthUser, UsersService } from '../users/users.service';
import { AuthSessionsService } from './auth-sessions.service';
import { passwordChangeExpired, sessionExpired } from './auth.errors';
import {
  PASSWORD_CHANGE_AUDIENCE,
  PasswordChangeClaims,
  signAccessToken,
  signPasswordChangeToken,
} from './auth.tokens';
import { ChangePasswordDto } from './dto/change-password.dto';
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
}

export interface LoggedInUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
}

// GEN-15: sign-up also logs the traveler in, so no separate login step is needed.
export interface RegistrationResult {
  user: RegisteredUser;
  tokens: SessionTokens;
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
  private readonly dummyHash = hash('dummy-password-for-timing', PASSWORD_HASH_ROUNDS);

  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly sessions: AuthSessionsService,
  ) {}

  // ACC-01. RegisterDto guarantees acceptedTerms === true; the acceptance time is stored per user.
  async register(dto: RegisterDto): Promise<RegistrationResult> {
    const passwordHash = await hash(dto.password, PASSWORD_HASH_ROUNDS);
    const user = await this.usersService.createTraveler({
      name: dto.name,
      email: dto.email,
      passwordHash,
      termsAcceptedAt: new Date(),
    });

    // GEN-15: the new account is signed in straight away, exactly like a login.
    const now = new Date();
    await this.usersService.recordSuccessfulLogin(user._id, now);
    const { tokens } = await this.startSession(user, now);

    return {
      user: {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        role: user.role,
        termsAcceptedAt: user.termsConsent!.acceptedAt,
        createdAt: (user as unknown as { createdAt: Date }).createdAt,
      },
      tokens,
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

    if (!(await compare(dto.password, user.passwordHash))) {
      const result = await this.usersService.recordFailedLogin(user._id, now);
      throw result.locked ? accountLocked(result.lockedUntil) : invalidCredentials();
    }

    // Only revealed once the credentials are proven correct.
    if (user.status === AccountStatus.SUSPENDED) {
      throw accountSuspended();
    }

    await this.usersService.recordSuccessfulLogin(user._id, now);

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
    const claims = changeToken ? await this.verifyChangeToken(changeToken) : null;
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

    if (!(await compare(dto.currentPassword, user.passwordHash))) {
      const result = await this.usersService.recordFailedLogin(user._id, now);
      if (result.locked) {
        await this.sessions.revokeAllForUser(user._id, now);
        throw accountLocked(result.lockedUntil);
      }
      throw fieldError('currentPassword', 'Current password is incorrect');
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
  async adminResetPassword(targetId: string): Promise<AdminPasswordReset> {
    const temporaryPassword = generateTemporaryPassword();
    const result = await this.usersService.adminResetPassword(
      targetId,
      await hash(temporaryPassword, PASSWORD_HASH_ROUNDS),
    );

    if (result.outcome === 'NOT_FOUND') throw userNotFound();
    if (result.outcome === 'FORBIDDEN_TARGET') throw adminTargetForbidden();

    await this.sessions.revokeAllForUser(result.userId, new Date());
    return {
      userId: result.userId,
      targetRole: result.role,
      temporaryPassword,
    };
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
    user: Pick<AuthUser, '_id' | 'name' | 'email' | 'role' | 'tokenVersion'>,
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

const toLoggedInUser = (
  user: Pick<AuthUser, '_id' | 'name' | 'email' | 'role'>,
): LoggedInUser => ({
  id: user._id.toString(),
  name: user.name,
  email: user.email,
  role: user.role,
});
