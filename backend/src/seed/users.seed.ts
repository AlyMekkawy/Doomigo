import { hash } from 'bcryptjs';
import { Types } from 'mongoose';

import { Role } from '../common/enums/shared.enums';
import { PASSWORD_HASH_ROUNDS } from '../config/business.constants';
import { ProviderType } from '../modules/users/users.enums';
import { AnyModel, SeedReport, insertOnly } from './seed.utils';

export const TEST_USER_EMAILS = {
  traveler: 'traveler@doomigo.test',
  airlineModerator: 'airline.mod@doomigo.test',
  hotelModerator: 'hotel.mod@doomigo.test',
};

// ACC-02: seeded accounts never receive a verification email, so they start verified.
// Accounts seeded before ACC-02 existed are marked verified too (only these emails).
const markSeededEmailVerified = (User: AnyModel, emails: string[]) =>
  User.updateMany(
    { email: { $in: emails }, emailVerifiedAt: null },
    { $set: { emailVerifiedAt: new Date() } },
    { timestamps: false },
  );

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
      emailVerifiedAt: new Date(),
    },
    report,
  );

  if (!inserted) {
    const existing = await User.findById(_id, { role: 1 }).lean<{
      role: Role;
    }>();
    // ACC-18: the seed is the only way to create an admin, so a setup that ends without one
    // must fail instead of reporting success.
    if (existing?.role !== Role.ADMIN) {
      throw new Error(
        `${normalizedEmail} already exists with role ${existing?.role}; choose another SEED_ADMIN_EMAIL (it was not changed to ADMIN)`,
      );
    }
    await markSeededEmailVerified(User, [normalizedEmail]);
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
        { ...user, passwordHash, emailVerifiedAt: new Date() },
        report,
      )
    )._id;
  }
  await markSeededEmailVerified(User, Object.values(TEST_USER_EMAILS));
  return ids as Record<keyof typeof TEST_USER_EMAILS, Types.ObjectId>;
};
