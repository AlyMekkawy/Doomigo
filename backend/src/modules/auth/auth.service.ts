import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { compare, hash } from 'bcryptjs';

import { Role } from '../../common/enums/shared.enums';
import {
  LOCKOUT_MINUTES,
  PASSWORD_HASH_ROUNDS,
} from '../../config/business.constants';
import { AccountStatus } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';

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

export interface JwtClaims {
  sub: string;
  role: Role;
  tv: number;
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

@Injectable()
export class AuthService {
  // Compared against when no usable account exists, so response time does not reveal it.
  private readonly dummyHash = hash('dummy-password-for-timing', PASSWORD_HASH_ROUNDS);

  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
  ) {}

  // ACC-01. RegisterDto guarantees acceptedTerms === true; the acceptance time is stored per user.
  async register(dto: RegisterDto): Promise<RegisteredUser> {
    const passwordHash = await hash(dto.password, PASSWORD_HASH_ROUNDS);
    const user = await this.usersService.createTraveler({
      name: dto.name,
      email: dto.email,
      passwordHash,
      termsAcceptedAt: new Date(),
    });

    return {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
      termsAcceptedAt: user.termsConsent!.acceptedAt,
      createdAt: (user as unknown as { createdAt: Date }).createdAt,
    };
  }

  // ACC-05 login, ACC-06 lockout. Shared by travelers, admins and moderators.
  async login(dto: LoginDto): Promise<{ user: LoggedInUser; token: string }> {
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

    const claims: JwtClaims = {
      sub: user._id.toString(),
      role: user.role,
      tv: user.tokenVersion,
    };

    return {
      user: {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        role: user.role,
      },
      token: await this.jwtService.signAsync(claims),
    };
  }
}
