/**
 * npm run seed: reference data, the admin account and test data.
 * Safe to run any number of times, including concurrently: it never deletes, reference data is
 * upserted from the CSV files, and everything else is insert-only.
 */
import 'reflect-metadata';

import { hash } from 'bcryptjs';

import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import mongoose from 'mongoose';

import {
  PASSWORD_HASH_ROUNDS,
  PASSWORD_RULE,
} from '../config/business.constants';
import {
  BlogPost,
  BlogPostSchema,
} from '../modules/blog/schemas/blog-post.schema';
import { Comment, CommentSchema } from '../modules/blog/schemas/comment.schema';
import { Like, LikeSchema } from '../modules/blog/schemas/like.schema';
import {
  Airline,
  AirlineSchema,
} from '../modules/flights/schemas/airline.schema';
import { Flight, FlightSchema } from '../modules/flights/schemas/flight.schema';
import { Hotel, HotelSchema } from '../modules/hotels/schemas/hotel.schema';
import {
  RoomAvailability,
  RoomAvailabilitySchema,
} from '../modules/hotels/schemas/room-availability.schema';
import { Room, RoomSchema } from '../modules/hotels/schemas/room.schema';
import {
  Itinerary,
  ItinerarySchema,
} from '../modules/itineraries/schemas/itinerary.schema';
import {
  Airport,
  AirportSchema,
} from '../modules/reference-data/schemas/airport.schema';
import {
  Attraction,
  AttractionSchema,
} from '../modules/reference-data/schemas/attraction.schema';
import {
  City,
  CitySchema,
} from '../modules/reference-data/schemas/city.schema';
import {
  Country,
  CountrySchema,
} from '../modules/reference-data/schemas/country.schema';
import { User, UserSchema } from '../modules/users/schemas/user.schema';
import { seedCommunity } from './community.seed';
import {
  backfillFlightLocalTimes,
  seedAirlines,
  seedFlights,
} from './flights.seed';
import { seedHotels } from './hotels.seed';
import { seedReferenceData } from './reference-data.seed';
import { SeedReport, log } from './seed.utils';
import { seedTestingFixtures } from './testing.seed';
import { seedAdmin, seedTestUsers } from './users.seed';

const BACKEND_ROOT = resolve(__dirname, '..', '..');

// Variables already set in the shell win over .env.
const loadEnv = () => {
  const envFile = resolve(BACKEND_ROOT, '.env');
  if (existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
};

const requireEnv = (name: string) => {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is not set (see backend/.env.example)`);
  }
  return value;
};

const requirePassword = (name: string) => {
  const value = requireEnv(name);
  if (!PASSWORD_RULE.test(value)) {
    throw new Error(
      `${name} must have at least 8 characters, with at least one letter and one digit`,
    );
  }
  return value;
};

// Logs where the seed writes without printing credentials.
const describeTarget = (uri: string) => {
  try {
    const url = new URL(uri);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return '(unparseable MONGODB_URI)';
  }
};

// Registers a model for every collection the app uses (each top-level schema names its
// collection), so a fresh database gets all of them with their indexes, not only the seeded ones.
const registerAllModels = () => {
  const modulesDir = resolve(__dirname, '..', 'modules');
  const files = readdirSync(modulesDir, { recursive: true, encoding: 'utf8' });
  for (const file of files) {
    if (!/schemas[\\/][^\\/]+\.schema\.ts$/.test(file)) continue;
    // require, not import(): ts-node compiles these .ts files only through require.
    const exported = require(resolve(modulesDir, file)) as Record<
      string,
      unknown
    >;
    for (const [key, value] of Object.entries(exported)) {
      const name = key.replace(/Schema$/, '');
      if (
        value instanceof mongoose.Schema &&
        value.get('collection') &&
        name !== key &&
        !mongoose.modelNames().includes(name)
      ) {
        mongoose.model(name, value);
      }
    }
  }
};

const main = async () => {
  loadEnv();
  if (process.env.NODE_ENV === 'production') {
    throw new Error('refusing to seed with NODE_ENV=production');
  }

  const uri = requireEnv('MONGODB_URI');
  const adminEmail = requireEnv('SEED_ADMIN_EMAIL');
  const adminPassword = requirePassword('SEED_ADMIN_PASSWORD');
  const testPassword = requirePassword('SEED_DEMO_PASSWORD');
  const referenceDir = resolve(
    process.env.SEED_REFERENCE_DIR ??
      resolve(BACKEND_ROOT, 'seed', 'reference'),
  );

  log(`target ${describeTarget(uri)}`);
  log(`reference files from ${referenceDir}`);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15_000 });

  try {
    const models = {
      Country: mongoose.model(Country.name, CountrySchema),
      City: mongoose.model(City.name, CitySchema),
      Airport: mongoose.model(Airport.name, AirportSchema),
      Attraction: mongoose.model(Attraction.name, AttractionSchema),
      User: mongoose.model(User.name, UserSchema),
      Airline: mongoose.model(Airline.name, AirlineSchema),
      Flight: mongoose.model(Flight.name, FlightSchema),
      Hotel: mongoose.model(Hotel.name, HotelSchema),
      Room: mongoose.model(Room.name, RoomSchema),
      RoomAvailability: mongoose.model(
        RoomAvailability.name,
        RoomAvailabilitySchema,
      ),
      BlogPost: mongoose.model(BlogPost.name, BlogPostSchema),
      Comment: mongoose.model(Comment.name, CommentSchema),
      Like: mongoose.model(Like.name, LikeSchema),
      Itinerary: mongoose.model(Itinerary.name, ItinerarySchema),
    };
    // Flights stored before FLT-03 local times get them first, so the unique index on the local
    // departure date can be built.
    const backfilled = await backfillFlightLocalTimes(models);
    if (backfilled > 0)
      log(`flights: ${backfilled} given local times (FLT-03)`);

    // Creates every collection and builds missing indexes; never drops any (unlike syncIndexes).
    registerAllModels();
    await Promise.all(
      mongoose.modelNames().map((name) => mongoose.model(name).init()),
    );

    await seedReferenceData(models, referenceDir);

    const report = new SeedReport();
    const adminId = await seedAdmin(
      models.User,
      adminEmail,
      adminPassword,
      report,
    );
    const airlineIds = await seedAirlines(models.Airline, report);
    await seedFlights(models, airlineIds, report);
    const hotelIds = await seedHotels(models, report);
    const users = await seedTestUsers(
      models.User,
      testPassword,
      { adminId, airlineId: airlineIds.DG, hotelId: hotelIds.cairo },
      report,
    );
    await seedCommunity(models, users, report);

    // npm run seed:testing: the extra data docs/TESTING.md needs.
    if (process.argv.includes('--testing')) {
      await seedTestingFixtures(
        { ...models, HotelBooking: mongoose.models.HotelBooking },
        {
          passwordHash: await hash(testPassword, PASSWORD_HASH_ROUNDS),
          adminId,
          traveler: users.traveler,
          airlineIds,
          hotelIds,
        },
        report,
      );
    }

    report.print();
    log('done');
  } finally {
    await mongoose.disconnect();
  }
};

main().catch((error: unknown) => {
  console.error(`[seed] FAILED: ${(error as Error).message ?? String(error)}`);
  process.exitCode = 1;
});
