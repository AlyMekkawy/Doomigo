import { ConflictException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { User, UserDocument } from './schemas/user.schema';

const MONGO_DUPLICATE_KEY = 11000;

export interface CreateTravelerInput {
  name: string;
  email: string;
  passwordHash: string;
  termsAcceptedAt: Date;
}

@Injectable()
export class UsersService {
  constructor(@InjectModel(User.name) private readonly userModel: Model<User>) {}

  // Role is never accepted from callers; the schema default (TRAVELER) applies.
  // The unique email index is the race-safe uniqueness guarantee.
  async createTraveler(input: CreateTravelerInput): Promise<UserDocument> {
    try {
      return await this.userModel.create({
        name: input.name,
        email: input.email,
        passwordHash: input.passwordHash,
        termsConsent: { acceptedAt: input.termsAcceptedAt, revokedAt: null },
      });
    } catch (error) {
      if ((error as { code?: number })?.code === MONGO_DUPLICATE_KEY) {
        const message = 'Email is already registered';
        throw new ConflictException({
          statusCode: 409,
          code: 'EMAIL_TAKEN',
          message,
          details: { email: [message] },
        });
      }
      throw error;
    }
  }
}
