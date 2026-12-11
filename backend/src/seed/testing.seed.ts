/**
 * npm run seed:testing: the extra data docs/TESTING.md needs on top of the base seed. Insert-only
 * like the rest of the seed. Bookings and reports are deliberately not seeded: testers make them
 * through the UI.
 */
import { Types } from 'mongoose';

import { BookingStatus, CabinClass, Role } from '../common/enums/shared.enums';
import { getBookingCurrency } from '../config/business.constants';
import { BlogPostStatus } from '../modules/blog/blog.enums';
import { FlightStatus } from '../modules/flights/flights.enums';
import { utcToLocalDateTime } from '../modules/flights/utils/flight-time.util';
import { Visibility } from '../modules/itineraries/itineraries.enums';
import { ProviderType } from '../modules/users/users.enums';
import { cabin, timeZones } from './flights.seed';
import {
  AnyModel,
  SeedReport,
  addDays,
  insertManyOnly,
  insertOnly,
  localDateInZone,
  seedId,
  utcDateString,
} from './seed.utils';

export const TESTING_EMAILS = {
  // Traveller: Deactivate account (ACC-12).
  deactivate: 'deactivate.me@doomigo.test',
  // Admin: Accounts, suspend and reset password (ACC-16, ACC-07a), without locking out the main traveller.
  suspend: 'suspend.me@doomigo.test',
};
const FILLER_ACCOUNTS = 10; // with the base accounts, more than one page of 10 (ACC-14, GEN-05)
const STORIES = 12; // more than one page (BLG-02, GEN-05)
const BUSY_FLIGHTS = 12; // with DG101, 13 CAI-DXB results on one day (GEN-05, FLT-15)

type Models = {
  User: AnyModel;
  Airline: AnyModel;
  City: AnyModel;
  BlogPost: AnyModel;
  Itinerary: AnyModel;
  Flight: AnyModel;
  Airport: AnyModel;
  Hotel: AnyModel;
  Room: AnyModel;
  HotelBooking: AnyModel;
};

export const seedTestingFixtures = async (
  models: Models,
  context: {
    passwordHash: string;
    adminId: Types.ObjectId;
    traveler: Types.ObjectId;
    airlineIds: Record<string, Types.ObjectId>;
    hotelIds: Record<string, Types.ObjectId>;
  },
  report: SeedReport,
) => {
  const providers = await seedProviders(models, report);
  await seedModerators(
    models.User,
    context.passwordHash,
    context.adminId,
    {
      airlines: { ...context.airlineIds, ...providers.airlines },
      hotels: { ...context.hotelIds, ...providers.hotels },
    },
    report,
  );
  const authors = await seedAccounts(models.User, context.passwordHash, report);
  await seedStories(models.BlogPost, [context.traveler, ...authors], report);
  await seedPrivateTrip(models.Itinerary, context.traveler, report);
  await seedFlights(models, context.airlineIds.DG, report);
  await seedCompletedStays(
    models,
    context.traveler,
    [context.hotelIds.cairo, context.hotelIds.dubai],
    report,
  );
};

// An airline and a hotel with no flights, rooms or policies, for the moderator set-up checks
// (FLT-03, FLT-08, FLT-09, HTL-03, HTL-09, HTL-10) and for the admin to deactivate (ACC-15)
// without hiding the base seed's providers.
const seedProviders = async (
  models: { Airline: AnyModel; Hotel: AnyModel; City: AnyModel },
  report: SeedReport,
) => {
  const wings = await insertOnly(
    models.Airline,
    { code: 'TW' },
    {
      code: 'TW',
      name: 'Testing Wings',
      description: 'Seeded empty test airline.',
    },
    report,
  );

  const city = await models.City.findById('cairo', { timeZone: 1 }).lean<{
    timeZone: string | null;
  }>();
  if (!city?.timeZone) {
    throw new Error('the test hotel needs the cairo city with a time zone');
  }
  const lodgeId = seedId('hotel:testing-lodge');
  await insertOnly(
    models.Hotel,
    { _id: lodgeId },
    {
      _id: lodgeId,
      name: 'Testing Lodge',
      cityId: 'cairo',
      address: '7 Test Street, Cairo',
      description: 'Seeded empty test hotel.',
      timeZone: city.timeZone,
      checkInTime: '15:00',
      checkOutTime: '11:00',
    },
    report,
  );
  return { airlines: { TW: wings._id }, hotels: { lodge: lodgeId } };
};

// One moderator for every provider the base seed leaves without one. The two on the new providers
// must change their password at first sign-in, like a moderator an admin creates (ACC-13).
const seedModerators = async (
  User: AnyModel,
  passwordHash: string,
  adminId: Types.ObjectId,
  providers: {
    airlines: Record<string, Types.ObjectId>;
    hotels: Record<string, Types.ObjectId>;
  },
  report: SeedReport,
) => {
  const moderators = [
    {
      name: 'Zed Sky',
      email: 'zt.mod@doomigo.test',
      type: ProviderType.AIRLINE,
      id: providers.airlines.ZT,
    },
    {
      name: 'Wendy Wings',
      email: 'wings.mod@doomigo.test',
      type: ProviderType.AIRLINE,
      id: providers.airlines.TW,
      firstSignIn: true,
    },
    {
      name: 'Mara Marina',
      email: 'dubai.mod@doomigo.test',
      type: ProviderType.HOTEL,
      id: providers.hotels.dubai,
    },
    {
      name: 'Remy Rive',
      email: 'paris.mod@doomigo.test',
      type: ProviderType.HOTEL,
      id: providers.hotels.paris,
    },
    {
      name: 'Lola Lodge',
      email: 'lodge.mod@doomigo.test',
      type: ProviderType.HOTEL,
      id: providers.hotels.lodge,
      firstSignIn: true,
    },
  ];
  for (const { type, id, firstSignIn, ...moderator } of moderators) {
    if (!id) throw new Error(`no provider for ${moderator.email}`);
    await insertOnly(
      User,
      { email: moderator.email },
      {
        ...moderator,
        role:
          type === ProviderType.AIRLINE
            ? Role.AIRLINE_MODERATOR
            : Role.HOTEL_MODERATOR,
        moderatorAssignment: {
          providerType: type,
          providerId: id,
          assignedAt: new Date(),
          assignedBy: adminId,
        },
        passwordHash,
        mustChangePassword: firstSignIn ?? false,
        emailVerifiedAt: new Date(),
      },
      report,
    );
  }
};

const seedAccounts = async (
  User: AnyModel,
  passwordHash: string,
  report: SeedReport,
) => {
  const accounts = [
    { name: 'Dee Activate', email: TESTING_EMAILS.deactivate },
    { name: 'Sue Spend', email: TESTING_EMAILS.suspend },
    ...Array.from({ length: FILLER_ACCOUNTS }, (_, i) => {
      const n = String(i + 1).padStart(2, '0');
      return {
        name: `Filler Traveller ${n}`,
        email: `filler${n}@doomigo.test`,
      };
    }),
  ];
  const ids: Types.ObjectId[] = [];
  for (const account of accounts) {
    const { _id } = await insertOnly(
      User,
      { email: account.email },
      {
        ...account,
        role: Role.TRAVELER,
        passwordHash,
        emailVerifiedAt: new Date(),
      },
      report,
    );
    ids.push(_id);
  }
  return ids;
};

const TAGS = ['cairo', 'dubai', 'food', 'budget', 'family', 'beaches'];

// Published stories by several authors, a day apart, two tags each (BLG-02, BLG-08, BLG-09),
// plus one draft that must stay private (BLG-03).
const seedStories = async (
  BlogPost: AnyModel,
  authors: Types.ObjectId[],
  report: SeedReport,
) => {
  for (let i = 0; i < STORIES; i++) {
    const n = String(i + 1).padStart(2, '0');
    const slug = `testing-story-${n}`;
    await insertOnly(
      BlogPost,
      { slug },
      {
        authorUserId: authors[i % authors.length],
        title: `Test story ${n}: ${TAGS[i % TAGS.length]} notes`,
        slug,
        body: `Seeded test story ${n} for docs/TESTING.md.`,
        status: BlogPostStatus.PUBLISHED,
        publishedAt: new Date(Date.now() - i * 86_400_000),
        tags: [TAGS[i % TAGS.length], TAGS[(i + 1) % TAGS.length]],
      },
      report,
    );
  }
  await insertOnly(
    BlogPost,
    { slug: 'testing-draft' },
    {
      authorUserId: authors[0],
      title: 'Test draft (never public)',
      slug: 'testing-draft',
      body: 'Seeded draft: guests and other travellers must not see it.',
      status: BlogPostStatus.DRAFT,
    },
    report,
  );
};

// A private trip for the access checks (ACC-11).
const seedPrivateTrip = async (
  Itinerary: AnyModel,
  owner: Types.ObjectId,
  report: SeedReport,
) => {
  const _id = seedId('itinerary:testing-private');
  await insertOnly(
    Itinerary,
    { _id },
    {
      _id,
      ownerUserId: owner,
      title: 'Private test trip (owner only)',
      countryIds: ['EG'],
      startDate: addDays(utcDateString(new Date()), 21),
      visibility: Visibility.PRIVATE,
      displayCurrency: 'EGP',
      days: [{ cityId: 'cairo', notes: 'Seeded private day.' }],
    },
    report,
  );
};

const seedFlights = async (
  models: { Flight: AnyModel; Airport: AnyModel },
  airlineId: Types.ObjectId,
  report: SeedReport,
) => {
  const zones = await timeZones(models.Airport, ['CAI', 'DXB']);
  const today = utcDateString(new Date());
  const flight = (
    flightNumber: string,
    departureUtc: Date,
    cabins: object[],
    status = FlightStatus.SCHEDULED,
  ) => {
    const arrivalUtc = new Date(departureUtc.getTime() + 210 * 60_000);
    const departureLocal = utcToLocalDateTime(departureUtc, zones.get('CAI')!);
    const departureLocalDate = departureLocal.slice(0, 10);
    return {
      filter: { airlineId, flightNumber, departureLocalDate },
      data: {
        airlineId,
        flightNumber,
        originAirportId: 'CAI',
        destinationAirportId: 'DXB',
        departureLocal,
        arrivalLocal: utcToLocalDateTime(arrivalUtc, zones.get('DXB')!),
        departureLocalDate,
        departureUtc,
        arrivalUtc,
        status,
        cabins,
      },
    };
  };
  const at = (date: string, hourUtc: number) =>
    new Date(`${date}T${String(hourUtc).padStart(2, '0')}:30:00.000Z`);

  const busyDay = addDays(today, 7);
  const items = Array.from({ length: BUSY_FLIGHTS }, (_, i) =>
    // Hours and prices run in different orders, so each sort gives a different list (FLT-15).
    flight(`DG${7001 + i}`, at(busyDay, 8 + i), [
      cabin(CabinClass.ECONOMY, 150, 600000 + ((i * 7) % 12) * 75000, 1, 23),
    ]),
  );
  // One seat per cabin: two travellers race for it (FLT-22).
  items.push(
    flight('DG7099', at(addDays(today, 8), 9), [
      cabin(CabinClass.ECONOMY, 1, 750000, 1, 23),
      cabin(CabinClass.BUSINESS, 1, 3000000, 2, 32),
    ]),
  );
  // Yesterday's flight: never searchable, editable or bookable (FLT-30).
  items.push(
    flight(
      'DG7098',
      at(addDays(today, -1), 6),
      [cabin(CabinClass.ECONOMY, 150, 900000, 1, 23)],
      FlightStatus.DEPARTED,
    ),
  );
  await insertManyOnly(models.Flight, items, report);
};

// Completed stays the traveller can review (HTL-23): one per hotel, so the one-review-per-stay
// check has a second stay to try. Stored as Completed, like the job that completes past stays.
const seedCompletedStays = async (
  models: { Hotel: AnyModel; Room: AnyModel; HotelBooking: AnyModel },
  traveler: Types.ObjectId,
  hotelIds: Types.ObjectId[],
  report: SeedReport,
) => {
  for (const [index, hotelId] of hotelIds.slice(0, 2).entries()) {
    const hotel = await models.Hotel.findById(hotelId).lean<{
      timeZone: string;
      checkInTime: string;
      checkOutTime: string;
      houseRules?: string;
      cancellationPolicy?: object | null;
    }>();
    const room = await models.Room.findOne({
      hotelId,
      roomNumber: '101',
    }).lean<{
      _id: Types.ObjectId;
      roomNumber: string;
      roomType: string;
      maxOccupancy: number;
      basePriceMinor: number;
    }>();
    if (!hotel || !room) {
      throw new Error(
        'completed stays need the base seed hotels; run npm run seed first',
      );
    }

    const checkOut = addDays(localDateInZone(new Date(), hotel.timeZone), -2);
    const checkIn = addDays(checkOut, -2);
    const nights = [checkIn, addDays(checkIn, 1)].map((localDate) => ({
      localDate,
      priceMinor: room.basePriceMinor,
    }));
    const total = nights.length * room.basePriceMinor;
    const finishedAt = new Date(`${checkOut}T12:00:00.000Z`);
    const _id = seedId(`hotel-booking:testing-completed-${index}`);

    await insertOnly(
      models.HotelBooking,
      { _id },
      {
        _id,
        userId: traveler,
        hotelId,
        rooms: [
          {
            roomId: room._id,
            roomNumber: room.roomNumber,
            roomType: room.roomType,
            maxOccupancy: room.maxOccupancy,
            adults: 2,
            pricePerNightMinor: room.basePriceMinor,
            nights,
            subtotalMinor: total,
          },
        ],
        checkInDate: checkIn,
        checkOutDate: checkOut,
        nightCount: nights.length,
        guestCount: 2,
        status: BookingStatus.COMPLETED,
        holdExpiresAt: new Date(`${checkIn}T00:00:00.000Z`),
        priceSnapshot: { currency: getBookingCurrency(), totalMinor: total },
        policySnapshot: {
          cancellationPolicy: hotel.cancellationPolicy ?? null,
          houseRules: hotel.houseRules,
          checkInTime: hotel.checkInTime,
          checkOutTime: hotel.checkOutTime,
          timeZone: hotel.timeZone,
        },
        policyAcceptedAt: new Date(`${checkIn}T00:00:00.000Z`),
        bookingReference: `TSTCP${index}`,
        confirmedAt: new Date(`${checkIn}T00:00:00.000Z`),
        completedAt: finishedAt,
      },
      report,
    );
  }
};
