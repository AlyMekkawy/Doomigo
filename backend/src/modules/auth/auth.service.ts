import { Injectable } from '@nestjs/common';
import { hash } from 'bcryptjs';

import { Role } from '../../common/enums/shared.enums';
import { PASSWORD_HASH_ROUNDS } from '../../config/business.constants';
import { UsersService } from '../users/users.service';
import { RegisterDto } from './dto/register.dto';

export interface RegisteredUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  termsAcceptedAt: Date;
  createdAt: Date;
}

@Injectable()
export class AuthService {
  constructor(private readonly usersService: UsersService) {}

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
}
