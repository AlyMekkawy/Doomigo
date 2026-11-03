import { hash } from 'bcryptjs';
import { Types } from 'mongoose';

import { Role } from '../common/enums/shared.enums';
import { ProviderType } from '../modules/users/users.enums';
import { AnyModel, SeedReport, insertOnly, warn } from './seed.utils';

// The auth module must hash and compare with bcryptjs at this cost.
export const PASSWORD_HASH_ROUNDS = 10;

export const TEST_USER_EMAILS = {
  traveler: 'traveler@doomigo.test',
  airlineModerator: 'airline.mod@doomigo.test',
  hotelModerator: 'hotel.mod@doomigo.test',
};

export const seedAdmin = async (
  User: AnyModel,
  email: string,
  password: string,
  report: SeedReport,
) => {
  const normalizedEmail = email.trim().toLowerCase();
  const { _id, inserted } = await insertOnly(
    User,
    { email: normalizedEmail },
    {
      name: 'Doomigo Admin',
      email: normalizedEmail,
      passwordHash: await hash(password, PASSWORD_HASH_ROUNDS),
      role: Role.ADMIN,
    },
    report,
  );

  if (!inserted) {
    const existing = await User.findById(_id, { role: 1 }).lean<{
      role: Role;
    }>();
    if (existing?.role !== Role.ADMIN) {
      warn(
        `${normalizedEmail} already exists with role ${existing?.role}; it was not changed to ADMIN`,
      );
    }
  }
  return _id;
};

export const seedTestUsers = async (
  User: AnyModel,
  password: string,
  links: {
    adminId: Types.ObjectId;
    airlineId: Types.ObjectId;
    hotelId: Types.ObjectId;
  },
  report: SeedReport,
) => {
  const passwordHash = await hash(password, PASSWORD_HASH_ROUNDS);
  const assignment = (
    providerType: ProviderType,
    providerId: Types.ObjectId,
  ) => ({
    providerType,
    providerId,
    assignedAt: new Date(),
    assignedBy: links.adminId,
  });

  const users = [
    {
      key: 'traveler',
      name: 'Tara Traveler',
      email: TEST_USER_EMAILS.traveler,
      role: Role.TRAVELER,
      profile: { country: 'EG', bio: 'Seeded test traveler.' },
      preferences: { displayCurrency: 'EGP' },
    },
    {
      key: 'airlineModerator',
      name: 'Adam Airline',
      email: TEST_USER_EMAILS.airlineModerator,
      role: Role.AIRLINE_MODERATOR,
      moderatorAssignment: assignment(ProviderType.AIRLINE, links.airlineId),
    },
    {
      key: 'hotelModerator',
      name: 'Hana Hotel',
      email: TEST_USER_EMAILS.hotelModerator,
      role: Role.HOTEL_MODERATOR,
      moderatorAssignment: assignment(ProviderType.HOTEL, links.hotelId),
    },
  ];

  const ids: Record<string, Types.ObjectId> = {};
  for (const { key, ...user } of users) {
    ids[key] = (
      await insertOnly(
        User,
        { email: user.email },
        { ...user, passwordHash },
        report,
      )
    )._id;
  }
  return ids as Record<keyof typeof TEST_USER_EMAILS, Types.ObjectId>;
};
