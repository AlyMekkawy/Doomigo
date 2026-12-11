/**
 * npm run seed:evaluation -- --date=YYYY-MM-DD [--reset]   the evaluation Seed List, for day D
 * npm run seed:evaluation:refresh                          re-applies U4's lock, S1 and HOLD-F5
 * npm run seed:evaluation -- --fx-fail | --fx-restore      FXF: drop / refetch the cached rates
 *
 * Everything goes through the backend's own services (the Nest application context, no HTTP
 * server), so seeded data passes the same rules as live data. Bookings are paid with real
 * Stripe test PaymentIntents and confirmed by a signed webhook, as Stripe would deliver it.
 * Past items (departed flight, completed stays) are booked for real on future dates and then
 * moved into the past, so they keep their PaymentIntents.
 *
 * Reference data comes from SEED_REFERENCE_DIR. Cities and airports are looked up by IATA code
 * or name: when the official datasets are missing (no Luxor), the nearest available ones are
 * used instead and every substitution is listed in the summary.
 */
import 'reflect-metadata';

import { hash } from 'bcryptjs';
import { deflateSync, crc32 } from 'node:zlib';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { INestApplicationContext } from '@nestjs/common';
import type { Connection, Model, Types } from 'mongoose';
import Stripe from 'stripe';

import { localDateTimeToUtc, utcToLocalDateTime } from '../modules/flights/utils/flight-time.util';
import { log, warn, SeedReport, addDays, utcDateString } from './seed.utils';

const BACKEND_ROOT = resolve(__dirname, '..', '..');
const FILES_DIR = resolve(BACKEND_ROOT, 'seed', 'evaluation-files');

// ---------- Arguments and environment ----------

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) =>
  args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];

const envFile = resolve(BACKEND_ROOT, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
// No scheduled sweeps while seeding (app.module skips ScheduleModule in tests); mail is logged.
process.env.NODE_ENV = 'test';

const required = (name: string) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set (see backend/.env.example)`);
  return value;
};

// ---------- Generated media (no binary files in the repo) ----------

// A 64x48 JPEG made with sharp, embedded so the backend needs no image library.
const JPEG = Buffer.from(
  '/9j/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAwAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCkAnVmAAAAAAAAAAAAAAAAAAAAAA//2Q==',
  'base64',
);

/** A solid-colour PNG with a darker band, so each seeded photo looks different. */
export function png(rgb: [number, number, number], width = 160, height = 120): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolour
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const shade = y > height * 0.66 ? 0.7 : 1;
    for (let x = 0; x < width; x++) {
      const at = y * (width * 3 + 1) + 1 + x * 3;
      rows[at] = Math.round(rgb[0] * shade);
      rows[at + 1] = Math.round(rgb[1] * shade);
      rows[at + 2] = Math.round(rgb[2] * shade);
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const PALETTE: [number, number, number][] = [
  [240, 120, 74], [111, 163, 218], [157, 175, 108], [245, 160, 42],
  [94, 149, 210], [194, 65, 12], [78, 107, 46], [37, 99, 168],
];
const photo = (i: number) => ({ buffer: png(PALETTE[i % PALETTE.length]) });

/** IMG: the files the TA uploads by hand. big.jpg stays a valid JPEG, padded with comment segments. */
function writeTestFiles(pdf: Buffer) {
  mkdirSync(FILES_DIR, { recursive: true });
  const comment = Buffer.alloc(65_535 + 2);
  comment.writeUInt16BE(0xfffe, 0);
  comment.writeUInt16BE(65_535, 2);
  const padding = Array.from({ length: 82 }, () => comment); // ~5.4 MB
  const big = Buffer.concat([JPEG.subarray(0, 2), ...padding, JPEG.subarray(2)]);
  writeFileSync(resolve(FILES_DIR, 'valid.jpg'), JPEG);
  writeFileSync(resolve(FILES_DIR, 'valid.png'), png([111, 163, 218]));
  writeFileSync(resolve(FILES_DIR, 'big.jpg'), big);
  writeFileSync(resolve(FILES_DIR, 'doc.pdf'), pdf);
  writeFileSync(resolve(FILES_DIR, 'airline-logo.png'), png([31, 42, 74], 120, 120));
  for (let i = 1; i <= 6; i++) writeFileSync(resolve(FILES_DIR, `image-${i}.png`), png(PALETTE[i]));
}

async function makePdf(): Promise<Buffer> {
  const PDFDocument = (await import('pdfkit')).default;
  const doc = new PDFDocument();
  const parts: Buffer[] = [];
  doc.on('data', (b: Buffer) => parts.push(b));
  const done = new Promise<void>((ok) => doc.on('end', ok));
  doc.text('Not an image: uploads must refuse this file (GEN-08).');
  doc.end();
  await done;
  return Buffer.concat(parts);
}

// ---------- Small helpers ----------

const SEED_PASSWORD_NOTE = 'SEED_DEMO_PASSWORD';
const email = (local: string) => `${local}@doomigo.test`;
const shiftLocal = (local: string, days: number) => `${addDays(local.slice(0, 10), days)}${local.slice(10)}`;
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const admin = (id: string) => ({ id, role: 'ADMIN', sessionId: 'seed' }) as never;
const req = { ip: '127.0.0.1' } as never;

type Doc = { _id: Types.ObjectId } & Record<string, unknown>;

// ---------- Main ----------

const main = async () => {
  if (process.env.SEED_ALLOW_PRODUCTION !== 'yes' && process.env.NODE_ENV === 'production') {
    throw new Error('refusing to seed with NODE_ENV=production');
  }
  const uri = required('MONGODB_URI');
  required('STRIPE_SECRET_KEY');
  required('STRIPE_WEBHOOK_SECRET');
  const demoPassword = required('SEED_DEMO_PASSWORD');

  const refreshOnly = flag('refresh');
  const fxMode = flag('fx-fail') ? 'fail' : flag('fx-restore') ? 'restore' : null;
  const today = utcDateString(new Date());
  const D = option('date') ?? (refreshOnly || fxMode ? today : undefined);
  if (!D || !/^\d{4}-\d{2}-\d{2}$/.test(D)) {
    throw new Error('pass the evaluation date: npm run seed:evaluation -- --date=YYYY-MM-DD');
  }
  if (D < today) throw new Error(`the evaluation date ${D} is in the past`);

  log(`target ${new URL(uri).host}${new URL(uri).pathname}, evaluation date D = ${D}`);

  // Imported here: app.module reads NODE_ENV when it loads.
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { NestFactory } = require('@nestjs/core') as typeof import('@nestjs/core');
  const { getConnectionToken } = require('@nestjs/mongoose') as typeof import('@nestjs/mongoose');
  const { AppModule } = require('../app.module') as typeof import('../app.module');
  /* eslint-enable @typescript-eslint/no-require-imports */

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const connection = app.get<Connection>(getConnectionToken());
    const ctx = await services(app, connection);
    if (fxMode) return await fx(ctx, fxMode);
    if (refreshOnly) return await refresh(ctx, demoPassword);

    if (flag('reset')) {
      log('--reset: dropping the database');
      await connection.dropDatabase();
      // A dropped database loses its indexes; the unique ones guard booking rules.
      await Promise.all(Object.values(connection.models).map((m) => m.createIndexes()));
    } else if (await ctx.m.User.exists({ email: email('u1.traveler') })) {
      throw new Error('this database already has evaluation data: run with --reset to start over');
    }

    await seed(ctx, D, demoPassword);
    await refresh(ctx, demoPassword);
  } finally {
    await app.close();
  }
};

// ---------- Service access ----------

async function services(app: INestApplicationContext, connection: Connection) {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const get = <T>(path: string, name: string): T => app.get((require(path) as Record<string, never>)[name]);
  /* eslint-enable @typescript-eslint/no-require-imports */
  const model = (name: string) => {
    const found = connection.models[name] as Model<Doc> | undefined;
    if (!found) throw new Error(`model ${name} is not registered`);
    return found;
  };
  return {
    connection,
    stripe: new Stripe(required('STRIPE_SECRET_KEY')),
    webhookSecret: required('STRIPE_WEBHOOK_SECRET'),
    m: {
      User: model('User'), Airport: model('Airport'), City: model('City'), Country: model('Country'),
      Flight: model('Flight'), FlightBooking: model('FlightBooking'), HotelBooking: model('HotelBooking'),
      RoomAvailability: model('RoomAvailability'), BlogPost: model('BlogPost'), Refund: model('Refund'),
      AuthSession: model('AuthSession'), ExchangeRate: model('ExchangeRate'),
    },
    users: get<any>('../modules/users/users.service', 'UsersService'),
    auth: get<any>('../modules/auth/auth.service', 'AuthService'),
    accounts: get<any>('../modules/administration/admin-accounts.controller', 'AdminAccountsController'),
    flights: get<any>('../modules/flights/flights.service', 'FlightsService'),
    hotels: get<any>('../modules/hotels/hotels.service', 'HotelsService'),
    flightCheckout: get<any>('../modules/flight-bookings/flight-checkout.service', 'FlightCheckoutService'),
    hotelCheckout: get<any>('../modules/hotel-bookings/hotel-checkout.service', 'HotelCheckoutService'),
    hotelBookings: get<any>('../modules/hotel-bookings/hotel-bookings.service', 'HotelBookingsService'),
    payments: get<any>('../modules/payments/payments.service', 'PaymentsService'),
    blog: get<any>('../modules/blog/blog.service', 'BlogService'),
    blogImages: get<any>('../modules/blog/blog-images.service', 'BlogImagesService'),
    itineraries: get<any>('../modules/itineraries/itineraries.service', 'ItinerariesService'),
    publicItineraries: get<any>('../modules/itineraries/public-itineraries.service', 'PublicItinerariesService'),
    reports: get<any>('../modules/administration/content-reports.service', 'ContentReportsService'),
    fx: get<any>('../modules/fx/fx.service', 'FxService'),
    budget: get<any>('../modules/itineraries/itinerary-budget.service', 'ItineraryBudgetService'),
    reference: get<any>('../modules/reference-data/reference-data.service', 'ReferenceDataService'),
  };
}
type Ctx = Awaited<ReturnType<typeof services>>;

// ---------- Stripe: pay and refund through the real flow ----------

async function deliver(ctx: Ctx, type: string, object: Record<string, unknown>) {
  const payload = JSON.stringify({ id: `evt_seed_${crypto.randomUUID()}`, type, data: { object } });
  const header = ctx.stripe.webhooks.generateTestHeaderString({ payload, secret: ctx.webhookSecret });
  await ctx.payments.handleWebhook(Buffer.from(payload), header);
}

/** Policies accepted, a PaymentIntent created by the app, paid with Stripe's test card, confirmed by webhook. */
async function pay(ctx: Ctx, type: 'FLIGHT' | 'HOTEL', bookingId: string, userId: string) {
  await ctx.payments.acceptPolicies(type, bookingId, userId);
  const started = await ctx.payments.startPayment(type, bookingId, userId);
  const intentId = String(started.clientSecret).split('_secret_')[0];
  await ctx.stripe.paymentIntents.confirm(intentId, {
    payment_method: 'pm_card_visa',
    return_url: process.env.APP_URL ?? 'http://localhost:3001',
  });
  await deliver(ctx, 'payment_intent.succeeded', { id: intentId, object: 'payment_intent' });
  const model = type === 'FLIGHT' ? ctx.m.FlightBooking : ctx.m.HotelBooking;
  const booking = await model.findById(bookingId).lean();
  if (booking?.status !== 'CONFIRMED') throw new Error(`${type} booking ${bookingId} was not confirmed`);
  return { intentId, reference: String(booking.bookingReference) };
}

/** Cancels as the traveller would; the refund goes to Stripe and its webhook marks it Refunded. */
async function cancel(ctx: Ctx, type: 'FLIGHT' | 'HOTEL', bookingId: string, userId: string) {
  const checkout = type === 'FLIGHT' ? ctx.flightCheckout : ctx.hotelCheckout;
  const quote = await checkout.getCancellationQuote(userId, bookingId);
  await checkout.cancelByUser(userId, bookingId, quote.refundMinor);
  for (let i = 0; i < 30 && quote.refundMinor > 0; i++) {
    const refunds = await ctx.m.Refund.find({ bookingId, stripeRefundId: { $type: 'string' } }).lean();
    if (refunds.length) {
      for (const r of refunds) await deliver(ctx, 'refund.updated', { id: r.stripeRefundId, object: 'refund' });
      return quote.refundMinor as number;
    }
    await sleep(500);
  }
  if (quote.refundMinor > 0) warn(`${type} ${bookingId}: the refund did not reach Stripe yet`);
  return quote.refundMinor as number;
}

// ---------- The Seed List ----------

async function seed(ctx: Ctx, D: string, password: string) {
  // Against a remote database this takes several minutes: say where it is.
  const started = Date.now();
  const step = (label: string) => log(`[${Math.round((Date.now() - started) / 1000)}s] ${label}`);
  const report = new SeedReport();
  const notes: string[] = [];
  const subs: string[] = [];
  const today = utcDateString(new Date());
  const d = (n: number) => addDays(D, n);

  // REF + A1: the existing seed's reference import and admin account.
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { seedReferenceData } = require('./reference-data.seed') as typeof import('./reference-data.seed');
  const { seedAdmin } = require('./users.seed') as typeof import('./users.seed');
  /* eslint-enable @typescript-eslint/no-require-imports */
  const referenceDir = resolve(process.env.SEED_REFERENCE_DIR?.trim() || resolve(BACKEND_ROOT, 'seed', 'reference'));
  const { connection } = ctx;
  await seedReferenceData(
    { Country: connection.models.Country, City: connection.models.City, Airport: connection.models.Airport, Attraction: connection.models.Attraction },
    referenceDir,
  );
  const adminId = (await seedAdmin(ctx.m.User, required('SEED_ADMIN_EMAIL'), required('SEED_ADMIN_PASSWORD'), report)).toString();

  // ----- Reference lookups, with substitutes when the official datasets are missing -----
  const airports = await ctx.m.Airport.find().lean<{ _id: string; cityId: string; countryCode: string; timeZone: string; name: string }[]>();
  const byCode = new Map(airports.map((a) => [a._id, a]));
  const CAI = byCode.get('CAI');
  if (!CAI) throw new Error('reference data has no CAI airport; load the official datasets (SEED_REFERENCE_DIR)');
  const others = airports.filter((a) => a.cityId !== CAI.cityId);
  let LXR = byCode.get('LXR');
  if (!LXR) {
    LXR = others.find((a) => a.countryCode === 'EG') ?? others[0];
    subs.push(`Luxor (LXR) is not in the reference data: ${LXR._id} (${LXR.cityId}) stands in for it (F1, F2, H4, I1, I2, I4).`);
  }
  const elsewhere = others.filter((a) => a._id !== LXR._id);
  const Y = elsewhere.find((a) => a.timeZone === CAI.timeZone) ?? elsewhere[0]; // routes "not CAI-LXR", F10/F11
  const Z = airports.find((a) => a.timeZone !== CAI.timeZone && a._id !== Y._id) ?? airports.find((a) => a.timeZone !== CAI.timeZone);
  if (!Y || !Z) throw new Error('reference data needs at least four airports in two time zones');
  const cairo = CAI.cityId;
  const luxor = LXR.cityId;
  const countriesFor = (...airportsUsed: { countryCode: string }[]) => [...new Set(['EG', ...airportsUsed.map((a) => a.countryCode)])];
  const usdSupported = await ctx.reference.isSupportedCurrency('USD');
  if (!usdSupported) subs.push('USD is not a supported currency in this reference data: I5 uses EUR for its activity instead.');

  step('1/9 accounts');
  // ----- Accounts -----
  const passwordHash = await hash(password, 12);
  const traveler = async (local: string, name: string) => {
    const user = await ctx.users.createTraveler({ name, email: email(local), passwordHash, termsAcceptedAt: new Date() });
    await ctx.m.User.updateOne({ _id: user._id }, { $set: { emailVerifiedAt: new Date(), 'preferences.displayCurrency': 'EGP' } });
    report.add('accounts', { inserted: 1 });
    return user._id.toString() as string;
  };
  const U1 = await traveler('u1.traveler', 'Laila Hassan');
  const U2 = await traveler('u2.traveler', 'Omar Farouk');
  const U3 = await traveler('u3.suspended', 'Sara Nabil');
  await traveler('u4.locked', 'Karim Adel'); // locked by refresh()
  const U5 = await traveler('u5.disposable', 'Mona Samir');
  const U6 = await traveler('u6.suspend-me', 'Youssef Gamal');
  const U7 = await traveler('u7.reset-me', 'Nour Tarek'); // known password (ADM-S02)
  const E: string[] = [];
  for (let i = 1; i <= 12; i++) E.push(await traveler(`traveler${String(i).padStart(2, '0')}`, `Traveller ${String(i).padStart(2, '0')}`));
  // A1 suspends U3 through the admin console's own handler: also the first LOG1 entry.
  await ctx.accounts.suspend(U3, { reason: 'Evaluation seed: suspended account (ACC-S03)' }, admin(adminId), req);

  step('2/9 airlines, hotels, moderators and policies');
  // ----- Providers (each creation is a PROVIDER_CREATED audit entry, LOG1) -----
  const actor = { id: adminId, ip: '127.0.0.1' };
  const AL1 = (await ctx.flights.createAirline({ name: 'Nile Wings', code: 'NW', description: 'Main evaluation airline (AL1).' }, photo(0), actor)).id as string;
  const AL2 = (await ctx.flights.createAirline({ name: 'Delta Sky', code: 'DS', description: 'Second airline (AL2).' }, undefined, actor)).id as string;
  const AL4 = (await ctx.flights.createAirline({ name: 'Oasis Air', code: 'OA', description: 'Airline for deactivation (AL4).' }, undefined, actor)).id as string;
  const hotel = (name: string, cityId: string, photos: number, extra: object = {}) =>
    ctx.hotels.create({ name, address: `${name}, main street`, cityId, checkInTime: '14:00', checkOutTime: '12:00', ...extra }, Array.from({ length: photos }, (_, i) => photo(i + 2)), actor);
  const H1 = (await hotel('Cairo Grand Hotel', cairo, 3, { starRating: 4, amenities: ['wifi', 'pool', 'breakfast', 'gym'], description: 'Main evaluation hotel (H1).' })).id as string;
  const H2 = (await hotel('Zamalek Garden Inn', cairo, 1, { starRating: 3, description: 'Unrated hotel (H2).' })).id as string;
  const H4 = (await hotel('Luxor Riverside', luxor, 1, { starRating: 3, description: 'Luxor hotel (H4).' })).id as string;
  report.add('providers', { inserted: 6 });

  // ----- Moderators, through the admin console (MODERATOR_CREATED audit entries) -----
  const moderator = async (local: string, name: string, role: string, providerId: string) => {
    const created = await ctx.accounts.createModerator({ name, email: email(local), role, providerId, temporaryPassword: password }, admin(adminId), req);
    const id = String(created.id ?? created.user?.id ?? (await ctx.m.User.findOne({ email: email(local) }).lean())?._id);
    // Seeded accounts sign in straight away; a live-created moderator (NEW-MOD) still must change it.
    await ctx.m.User.updateOne({ _id: id }, { $set: { mustChangePassword: false, emailVerifiedAt: new Date() } });
    report.add('accounts', { inserted: 1 });
    return id;
  };
  const M1 = await moderator('m1.airline', 'Hany Airline', 'AIRLINE_MODERATOR', AL1);
  const M2 = await moderator('m2.airline', 'Dina Airline', 'AIRLINE_MODERATOR', AL2);
  const M3 = await moderator('m3.hotel', 'Rania Hotel', 'HOTEL_MODERATOR', H1);
  const M4 = await moderator('m4.hotel', 'Tamer Hotel', 'HOTEL_MODERATOR', H2);
  const M5 = await moderator('m5.airline', 'Ashraf Airline', 'AIRLINE_MODERATOR', AL4);
  const M6 = await moderator('m6.hotel', 'Luxor Hotel Desk', 'HOTEL_MODERATOR', H4);
  notes.push('H4 has a moderator (m6.hotel) only because rooms are created by a hotel moderator.');

  // ----- Policies: tiers 7 days = 100%, 3 days = 50%, 1 day = 20%; extra bag 200, max 2 -----
  const tiers = [{ days: 7, pct: 100 }, { days: 3, pct: 50 }, { days: 1, pct: 20 }];
  for (const [airline, mod] of [[AL1, M1], [AL2, M2], [AL4, M5]] as const) {
    await ctx.flights.setCancellationPolicy(airline, mod, { cancellationTiers: tiers.map((t) => ({ daysBeforeDeparture: t.days, refundPercent: t.pct })) });
    await ctx.flights.setBaggagePolicy(airline, mod, { extraBagPriceMinor: 20_000, maxExtraBagsPerPassenger: 2 });
  }
  for (const [h, mod] of [[H1, M3], [H2, M4], [H4, M6]] as const) {
    await ctx.hotels.updateHotelPolicies(h, mod, { cancellationTiers: tiers.map((t) => ({ daysBeforeCheckIn: t.days, refundPercent: t.pct })) });
  }

  step('3/9 flights');
  // ----- Flights -----
  type Port = { _id: string; timeZone: string };
  const flight = async (mod: string, number: string, from: Port, to: Port, date: string, time: string, cabins: [string, number, number, number, number][]) => {
    const dep = `${date}T${time}`;
    // Two hours in the air, shown in the destination's own time zone (FLT-03).
    const arr = utcToLocalDateTime(new Date(localDateTimeToUtc(dep, from.timeZone).getTime() + 2 * 3_600_000), to.timeZone);
    const created = await ctx.flights.createFlight({ flightNumber: number, originAirportId: from._id, destinationAirportId: to._id, departureLocal: dep, arrivalLocal: arr }, mod);
    let latest = created;
    for (const [cabinClass, capacity, priceMinor, freeBagCount, maxWeightKgPerBag] of cabins) {
      latest = await ctx.flights.addCabin(created.id, { cabinClass, capacity, priceMinor, freeBagCount, maxWeightKgPerBag }, mod);
    }
    report.add('flights', { inserted: 1 });
    const cabin = (cls: string) => (latest.cabins as { id: string; cabinClass: string }[]).find((c) => c.cabinClass === cls)!.id;
    return { id: created.id as string, number, economy: cabin('ECONOMY'), dep, arr };
  };
  const standard: [string, number, number, number, number][] = [['ECONOMY', 60, 100_000, 1, 23], ['BUSINESS', 12, 200_000, 2, 32]];
  const F1 = await flight(M1, 'NW101', CAI, LXR, d(5), '09:00', standard);
  const F2 = await flight(M1, 'NW102', LXR, CAI, d(9), '17:00', standard);
  const F3 = await flight(M1, 'NW301', CAI, Y, d(6), '11:00', [['ECONOMY', 1, 100_000, 1, 23]]);
  const F4 = await flight(M1, 'NW401', CAI, Y, d(5), '13:00', standard);
  const F4b = await flight(M1, 'NW403', CAI, Y, d(6), '13:00', standard); // BON-CHG
  const F5 = await flight(M1, 'NW501', Y, CAI, d(12), '08:00', standard);
  const F6 = await flight(M1, 'NW601', CAI, Y, d(3), '07:00', standard); // moved into the past below
  const F7 = await flight(M1, 'NW701', CAI, Z, d(7), '10:00', standard);
  const F8 = await flight(M2, 'DS801', CAI, Y, d(6), '15:00', standard);
  const F9 = await flight(M5, 'OA901', CAI, Y, d(10), '12:00', standard);
  const F10 = await flight(M2, 'DS110', Y, CAI, d(5), '09:30', standard);
  const F11 = await flight(M2, 'DS111', CAI, Y, d(8), '18:30', standard);

  step('4/9 flight bookings (real Stripe payments, about 2 minutes)');
  const passenger = (name: string) => ({ fullName: name, dateOfBirth: '1990-05-17', documentNumber: `P${Math.floor(1e7 + Math.random() * 9e7)}`, passengerType: 'ADULT' });
  const holdFlight = async (userId: string, f: { id: string; economy: string }, name: string) =>
    (await ctx.flightCheckout.book(userId, { tripType: 'ONE_WAY', segments: [{ direction: 'OUTBOUND', flightId: f.id, cabinId: f.economy }], passengers: [passenger(name)] })).id as string;
  const bookFlight = async (userId: string, f: { id: string; economy: string }, name: string) => {
    const id = await holdFlight(userId, f, name);
    return { id, ...(await pay(ctx, 'FLIGHT', id, userId)) };
  };
  const FB1 = await bookFlight(U1, F4, 'Laila Hassan');
  const FB2 = await bookFlight(U1, F1, 'Laila Hassan');
  const FB2refund = await cancel(ctx, 'FLIGHT', FB2.id, U1);
  const FB3 = await bookFlight(U2, F4, 'Omar Farouk');
  const FB4 = await bookFlight(U6, F9, 'Youssef Gamal');
  const FB5 = await bookFlight(U2, F5, 'Omar Farouk');
  const FB6 = await bookFlight(U1, F6, 'Laila Hassan');
  report.add('flight bookings', { inserted: 6 });

  // FB7: a hold with a PaymentIntent that ran out; the app expires it and releases the seat.
  const FB7 = await holdFlight(U2, F1, 'Omar Farouk');
  await ctx.payments.acceptPolicies('FLIGHT', FB7, U2);
  const fb7Start = await ctx.payments.startPayment('FLIGHT', FB7, U2);
  await ctx.m.FlightBooking.updateOne({ _id: FB7 }, { $set: { holdExpiresAt: new Date(Date.now() - 15 * 60_000) } });
  await ctx.flightCheckout.expireBooking(FB7);
  const fb7Intent = String(fb7Start.clientSecret).split('_secret_')[0];
  if ((await ctx.stripe.paymentIntents.retrieve(fb7Intent)).status !== 'canceled') {
    await ctx.stripe.paymentIntents.cancel(fb7Intent);
    notes.push('FB7: the app did not cancel the PaymentIntent of the expired hold itself; the seed cancelled it.');
  }

  // F6 + FB6: moved 4 days before today, then the app marks the flight Departed and FB6 Completed.
  const shift = -(4 + (Date.parse(d(3)) - Date.parse(today)) / 86_400_000);
  const flightDoc = await ctx.m.Flight.findById(F6.id).lean();
  const ms = shift * 86_400_000;
  await ctx.m.Flight.updateOne({ _id: F6.id }, { $set: {
    departureUtc: new Date((flightDoc!.departureUtc as Date).getTime() + ms), arrivalUtc: new Date((flightDoc!.arrivalUtc as Date).getTime() + ms),
    departureLocal: shiftLocal(F6.dep, shift), arrivalLocal: shiftLocal(F6.arr, shift), departureLocalDate: addDays(F6.dep.slice(0, 10), shift),
  } });
  const fb6 = await ctx.m.FlightBooking.findById(FB6.id).lean<{ segments: { flightSnapshot: { departureUtc: Date; arrivalUtc: Date } }[] }>();
  await ctx.m.FlightBooking.updateOne({ _id: FB6.id }, { $set: {
    'segments.0.flightSnapshot.departureUtc': new Date(fb6!.segments[0].flightSnapshot.departureUtc.getTime() + ms),
    'segments.0.flightSnapshot.arrivalUtc': new Date(fb6!.segments[0].flightSnapshot.arrivalUtc.getTime() + ms),
  } });
  await ctx.flights.syncDepartedStatus();
  await ctx.flightCheckout.completeFinishedBookings();

  // NOT1: a schedule change on F4 (30 minutes later, same day) notifies U1 (FB1) and U2 (FB3).
  await ctx.flights.updateFlight(F4.id, { departureLocal: `${d(5)}T13:30`, arrivalLocal: `${d(5)}T15:30` }, M1);

  step('5/9 rooms and hotel bookings');
  // ----- Hotels and rooms -----
  const room = async (h: string, mod: string, number: string, price: number, photos = 0) => {
    const created = await ctx.hotels.createRoom(h, mod, { roomNumber: number, roomType: 'Double', bedCount: 1, maxOccupancy: 2, basePriceMinor: price }, Array.from({ length: photos }, (_, i) => photo(i + 4)));
    const id = (created.id ?? created.room?.id) as string;
    await ctx.hotels.createRoomAvailability(h, id, mod, { startDate: d(1), endDate: d(30) });
    report.add('rooms', { inserted: 1 });
    return id;
  };
  const R: Record<string, string> = {};
  for (const [n, price] of [[101, 1000], [102, 1500], [103, 1200], [104, 1100], [105, 1300], [106, 2000], [107, 2000], [108, 900]] as const) {
    R[n] = await room(H1, M3, String(n), price * 100, n === 101 ? 1 : 0);
  }
  await ctx.hotels.updateRoomAvailability(H1, R[105], M3, { startDate: d(5), endDate: d(8), status: 'BLOCKED', blockedReason: 'Maintenance' });
  await room(H2, M4, '201', 80_000);
  await room(H2, M4, '202', 80_000);
  await room(H4, M6, '301', 90_000);

  const holdStay = async (userId: string, h: string, roomId: string, from: string, to: string) =>
    (await ctx.hotelCheckout.book(userId, { hotelId: h, checkInDate: from, checkOutDate: to, rooms: [{ roomId, adults: 1 }] })).id as string;
  const bookStay = async (userId: string, h: string, roomId: string, from: string, to: string) => {
    const id = await holdStay(userId, h, roomId, from, to);
    return { id, ...(await pay(ctx, 'HOTEL', id, userId)) };
  };
  const HB2 = await bookStay(U1, H1, R[101], d(20), d(22));
  const HB4 = await bookStay(U2, H1, R[108], d(5), d(6));
  const HB5 = await bookStay(U2, H1, R[104], d(6), d(7));
  const HB6 = await bookStay(U1, H1, R[102], d(25), d(26));
  await cancel(ctx, 'HOTEL', HB6.id, U1);
  // HB3: an expired hotel hold.
  const HB3 = await holdStay(U2, H1, R[103], d(12), d(13));
  await ctx.m.HotelBooking.updateOne({ _id: HB3 }, { $set: { holdExpiresAt: new Date(Date.now() - 15 * 60_000) } });
  await ctx.hotelCheckout.expireBooking(HB3);

  step('6/9 past stays and reviews (12 Stripe payments, a few minutes)');
  // HB1 and the RV1 stays: booked on R107 far ahead, then moved to distinct past nights.
  await ctx.hotels.createRoomAvailability(H1, R[107], M3, { startDate: d(200), endDate: d(240) });
  const pastStay = async (userId: string, index: number) => {
    const from = d(200 + index * 2);
    const stay = await bookStay(userId, H1, R[107], from, addDays(from, 1));
    const past = addDays(today, -60 + index * 3);
    const nights = await ctx.m.RoomAvailability.find({ bookingId: stay.id }).lean<{ _id: Types.ObjectId; localDate: string }[]>();
    const offset = (Date.parse(past) - Date.parse(from)) / 86_400_000;
    for (const n of nights) await ctx.m.RoomAvailability.updateOne({ _id: n._id }, { $set: { localDate: addDays(n.localDate, offset) } });
    const doc = await ctx.m.HotelBooking.findById(stay.id).lean<{ rooms: { nights: { localDate: string }[] }[] }>();
    await ctx.m.HotelBooking.updateOne({ _id: stay.id }, { $set: {
      checkInDate: past, checkOutDate: addDays(past, 1),
      rooms: doc!.rooms.map((r) => ({ ...r, nights: r.nights.map((n) => ({ ...n, localDate: addDays(n.localDate, offset) })) })),
    } });
    return stay;
  };
  const HB1 = await pastStay(U1, 0);
  const reviewers = [U5, ...E.slice(0, 10)];
  const reviewStays: string[] = [];
  for (let i = 0; i < reviewers.length; i++) reviewStays.push((await pastStay(reviewers[i], i + 1)).id);
  await ctx.hotelCheckout.completeFinishedStays();
  const reviewIds: string[] = [];
  for (let i = 0; i < reviewers.length; i++) {
    const review = await ctx.hotelBookings.createReview(reviewers[i], reviewStays[i], { rating: [5, 4, 5, 3, 4, 5, 4, 2, 5, 4, 3][i], text: `Stay ${i + 1}: ${['Great location.', 'Clean rooms.', 'Friendly staff.', 'Noisy at night.', 'Lovely pool.'][i % 5]}` });
    reviewIds.push(review.id as string);
  }
  report.add('reviews', { inserted: reviewIds.length });

  step('7/9 itineraries (the 60-day one is slow)');
  // ----- Itineraries -----
  const itinerary = async (owner: string, title: string, countryIds: string[], startDate: string, cities: string[], notes?: (i: number) => string) => {
    const created = await ctx.itineraries.create(owner, { title, countryIds, startDate });
    let detail: any;
    for (let i = 0; i < cities.length; i++) {
      detail = await ctx.itineraries.addDay(owner, created.id, { cityId: cities[i], notes: notes?.(i) });
      if (cities.length > 10 && (i + 1) % 10 === 0) log(`      ${title}: ${i + 1}/${cities.length} days`);
    }
    report.add('itineraries', { inserted: 1 });
    return { id: created.id as string, days: (detail?.days ?? []) as { id: string }[] };
  };
  const countries = countriesFor(CAI, LXR);
  const I1 = await itinerary(U1, 'Cairo and Luxor long weekend', countries, d(5), [cairo, cairo, luxor, luxor], (i) => `Day ${i + 1} notes`);
  for (const [i, day] of I1.days.entries()) await ctx.itineraries.addActivity(U1, I1.id, day.id, { title: ['Egyptian Museum', 'Khan el-Khalili', 'Karnak Temple', 'Valley of the Kings'][i], startTime: '10:00' });

  const I2 = await itinerary(U1, 'Nile Valley in five days', countries, d(14), [cairo, cairo, luxor, luxor, luxor]);
  for (const [i, day] of I2.days.entries()) {
    const after = await ctx.itineraries.addActivity(U1, I2.id, day.id, { title: `Nile day ${i + 1}`, description: 'Sightseeing', cost: { amountMinor: 30_000, currency: 'EGP' } });
    const activity = after.days[i].activities.at(-1);
    await ctx.itineraries.addActivityImage(U1, activity.id, photo(i));
    await ctx.itineraries.addBudgetEntry(U1, I2.id, day.id, { category: 'FOOD', amountMinor: 40_000, currency: 'EGP' });
  }
  await ctx.itineraries.addTransportCost(U1, I2.id, { fromCityId: cairo, toCityId: luxor, dayId: I2.days[2].id, mode: 'TRAIN', amountMinor: 80_000, currency: 'EGP' });
  await ctx.itineraries.update(U1, I2.id, { visibility: 'PUBLIC' });

  const I3 = await itinerary(U1, 'Two months in Egypt (60 days)', ['EG'], d(30), Array.from({ length: 60 }, () => cairo));
  await ctx.itineraries.update(U1, I3.id, { visibility: 'PUBLIC' });
  const I3c = await ctx.publicItineraries.clone(U2, I3.id);

  const I4 = await itinerary(U1, 'Budget check', countries, d(40), [cairo, luxor]);
  for (const [category, amount] of [['FOOD', 500], ['ACCOMMODATION', 2000], ['LOCAL_TRANSPORT', 300]] as const) {
    await ctx.itineraries.addBudgetEntry(U1, I4.id, I4.days[0].id, { category, amountMinor: amount * 100, currency: 'EGP' });
  }
  await ctx.itineraries.addActivity(U1, I4.id, I4.days[0].id, { title: 'Pyramids entry', cost: { amountMinor: 70_000, currency: 'EGP' } });
  await ctx.itineraries.addTransportCost(U1, I4.id, { fromCityId: cairo, toCityId: luxor, dayId: I4.days[1].id, mode: 'TRAIN', amountMinor: 100_000, currency: 'EGP' });

  const I5 = await itinerary(U1, 'Mixed currencies', ['EG'], d(50), [cairo]);
  await ctx.itineraries.addBudgetEntry(U1, I5.id, I5.days[0].id, { category: 'FOOD', amountMinor: 100_000, currency: 'EGP' });
  await ctx.itineraries.addActivity(U1, I5.id, I5.days[0].id, { title: 'Guided tour', cost: { amountMinor: 5_000, currency: usdSupported ? 'USD' : 'EUR' } });

  const I6 = await itinerary(U5, 'Alexandria day trip ideas', ['EG'], d(20), [cairo]);
  await ctx.itineraries.update(U5, I6.id, { visibility: 'PUBLIC' });
  const I7 = await itinerary(U2, 'Cairo food crawl', ['EG'], d(22), [cairo]);
  await ctx.itineraries.update(U2, I7.id, { visibility: 'PUBLIC' });

  step('8/9 blog posts, likes and reports');
  // ----- Blog -----
  const post = async (author: string, title: string, tags: string[], status: string, images = 0) => {
    const created = await ctx.blog.create(author, { title, body: `${title}. A short travel story written for the evaluation seed.`, tags, status });
    for (let i = 0; i < images; i++) await ctx.blogImages.addImage(author, created.id, photo(i + 1));
    report.add('posts', { inserted: 1 });
    return created.id as string;
  };
  const P1 = await post(U1, 'Packing list for Upper Egypt', ['packing', 'egypt'], 'DRAFT', 1);
  const P2 = await post(U1, 'Sunset felucca on the Nile', ['egypt', 'nile'], 'PUBLISHED', 2);
  const P3 = await post(U2, 'Street food in downtown Cairo', ['food'], 'PUBLISHED');
  const C1 = await ctx.blog.addComment(P2, U2, { body: 'Beautiful photos!' });
  await ctx.blog.like(P2, U2); // L1
  const C2 = await ctx.blog.addComment(P2, E[10], { body: 'Buy cheap tours at my site!!!' });
  const C3 = await ctx.blog.addComment(P2, E[11], { body: 'This is rude and off-topic.' });
  await ctx.blog.addComment(P2, U5, { body: 'Thanks for the tips.' });
  const P = [];
  for (let i = 0; i < 11; i++) P.push(await post(E[i], `Luxor trip story ${i + 4}`, ['luxor'], 'PUBLISHED'));
  // Distinct like counts 10..2, then P13 and P14 tie on 1 with different dates.
  const scores = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 1];
  for (let i = 0; i < 11; i++) {
    const likers = [U1, U2, U6, U7, ...E].filter((u) => u !== E[i]); // never the author
    for (let j = 0; j < scores[i]; j++) await ctx.blog.like(P[i], likers[j]);
    await ctx.m.BlogPost.updateOne({ _id: P[i] }, { $set: { publishedAt: new Date(`${addDays(today, -30 + i)}T10:00:00.000Z`) } });
  }
  const P15 = await post(U5, 'My first trip with Doomigo', ['travel'], 'PUBLISHED');
  await post(U6, 'Hurghada diving weekend', ['diving'], 'PUBLISHED');

  // ----- Reports (REP1-REP4), by different users -----
  const report4 = async (by: string, targetType: string, targetId: string) => ctx.reports.createReport(by, { targetType, targetId, reason: 'SPAM', details: 'Evaluation seed report' });
  await report4(E[11], 'BLOG_POST', P[1]); // REP1 on P5
  await report4(U1, 'COMMENT', C2.id); // REP2 on C2
  await report4(U2, 'REVIEW', reviewIds[3]); // REP3 on a review in RV1
  await report4(U6, 'ITINERARY', I7.id); // REP4 on I7

  step('9/9 exchange rates, test files and checks');
  // ----- FX1 -----
  const rates = await ctx.fx.getRates(new Date()).catch(() => null);
  if (!rates) notes.push('FX1: the exchange-rate API could not be reached; run npm run seed:evaluation -- --fx-restore once online.');

  // ----- IMG -----
  writeTestFiles(await makePdf());

  // ----- Verification: the Seed List's checkable promises, read back from the database -----
  const status = async (model: Model<Doc>, id: string) => String((await model.findById(id).lean())?.status);
  const count = (name: string, filter: object) => (connection.models[name] as Model<Doc>).countDocuments(filter);
  const unread = await connection.models.Notification.distinct('type', { userId: U1, readAt: null });
  const budget = await ctx.budget.getBudgetSummary(U1, I4.id, 'EGP').catch(() => null);
  const f3 = await ctx.m.Flight.findById(F3.id).lean<{ cabins: { seatsAvailable: number }[] }>();
  const checks: [string, boolean][] = [
    ['FB1, HB2 Confirmed (U1 protected)', (await status(ctx.m.FlightBooking, FB1.id)) === 'CONFIRMED' && (await status(ctx.m.HotelBooking, HB2.id)) === 'CONFIRMED'],
    ['FB2, HB6 Cancelled', (await status(ctx.m.FlightBooking, FB2.id)) === 'CANCELLED' && (await status(ctx.m.HotelBooking, HB6.id)) === 'CANCELLED'],
    ['FB3, FB4, FB5, HB4, HB5 Confirmed', (await Promise.all([status(ctx.m.FlightBooking, FB3.id), status(ctx.m.FlightBooking, FB4.id), status(ctx.m.FlightBooking, FB5.id), status(ctx.m.HotelBooking, HB4.id), status(ctx.m.HotelBooking, HB5.id)])).every((s) => s === 'CONFIRMED')],
    ['FB6 past (Completed), F6 Departed', (await status(ctx.m.FlightBooking, FB6.id)) === 'COMPLETED' && (await status(ctx.m.Flight, F6.id)) === 'DEPARTED'],
    ['FB7, HB3 Expired', (await status(ctx.m.FlightBooking, FB7)) === 'EXPIRED' && (await status(ctx.m.HotelBooking, HB3)) === 'EXPIRED'],
    ['HB1 Completed with no review', (await status(ctx.m.HotelBooking, HB1.id)) === 'COMPLETED' && (await count('Review', { hotelBookingId: HB1.id })) === 0],
    ['RV1: 11 reviews on H1, one by U5', (await count('Review', { hotelId: H1 })) === 11 && (await count('Review', { hotelId: H1, authorUserId: U5 })) === 1],
    ['F3: exactly 1 Economy seat', f3?.cabins[0]?.seatsAvailable === 1],
    ['I4 budget total 4,500 EGP', budget?.totalMinor === 450_000],
    ['I3: 60 days, cloned by U2', (await ctx.itineraries.getById(U1, I3.id)).days.length === 60 && Boolean(I3c.id)],
    ['U3 Suspended', (await ctx.m.User.findById(U3).lean())?.status === 'SUSPENDED'],
    ['NOT1: confirmation, cancellation/refund, schedule change unread', ['BOOKING_CONFIRMED', 'FLIGHT_SCHEDULE_CHANGED'].every((t) => unread.includes(t)) && (unread.includes('BOOKING_CANCELLED') || unread.includes('REFUND_ISSUED'))],
    ['LOG1: at least 3 admin actions', (await count('AuditLog', {})) >= 3],
    ['REP1-REP4 open', (await count('ContentReport', { status: 'OPEN' })) === 4],
    ['ACC-LIST: at least 11 accounts', (await ctx.m.User.countDocuments()) >= 11],
    ['FX1: rates cached', (await ctx.m.ExchangeRate.countDocuments()) > 0],
  ];
  for (const [label, ok] of checks) (ok ? log : warn)(`${ok ? '✓' : '✗'} ${label}`);
  if (checks.some(([, ok]) => !ok)) notes.push(`Verification failed for: ${checks.filter(([, ok]) => !ok).map(([l]) => l).join('; ')}.`);

  // ----- Summary -----
  const ref = async (id: string, model = ctx.m.FlightBooking) => String((await model.findById(id).lean())?.bookingReference ?? '-');
  const lines = [
    `# Evaluation seed, D = ${D}`,
    '',
    `Every non-admin account uses the ${SEED_PASSWORD_NOTE} password; the admin uses SEED_ADMIN_PASSWORD.`,
    '',
    '## Accounts',
    `A1 ${required('SEED_ADMIN_EMAIL')} · U1 ${email('u1.traveler')} · U2 ${email('u2.traveler')} · U3 ${email('u3.suspended')} (suspended) · U4 ${email('u4.locked')} (locked until the next refresh + 15 min) · U5 ${email('u5.disposable')} · U6 ${email('u6.suspend-me')} · U7 ${email('u7.reset-me')}`,
    `M1 ${email('m1.airline')} (AL1 Nile Wings) · M2 ${email('m2.airline')} (AL2 Delta Sky) · M3 ${email('m3.hotel')} (H1) · M4 ${email('m4.hotel')} (H2) · M5 ${email('m5.airline')} (AL4 Oasis Air)`,
    `Fillers: traveler01-12@doomigo.test (P4-P14 authors, RV1 reviewers). Live (not seeded): NEW-MOD new.moderator@doomigo.test, registration new.traveler@doomigo.test.`,
    '',
    '## Flights',
    `F1 ${F1.number} ${CAI._id}->${LXR._id} ${F1.dep} · F2 ${F2.number} ${F2.dep} · F3 ${F3.number} (1 seat) · F4 ${F4.number} ${CAI._id}->${Y._id} ${d(5)}T13:30 (schedule changed) · F5 ${F5.number} · F6 ${F6.number} (departed) · F8 ${F8.number} (AL2) · F9 ${F9.number} (AL4) · F10 ${F10.number} ${Y._id}->CAI ${d(5)} · F11 ${F11.number} CAI->${Y._id} ${d(8)} · BON-CHG ${F4b.number} same route/cabin as F4`,
    `F7 ${F7.number} ${CAI._id} (${CAI.timeZone}) -> ${Z._id} (${Z.timeZone}): local ${F7.dep} -> ${F7.arr}; UTC times in the flight document (GEN-S04).`,
    `EMPTY: ${LXR._id} -> ${CAI._id} on ${d(6)} has no flights.`,
    `Bookings: FB1 ${await ref(FB1.id)} · FB2 ${await ref(FB2.id)} (cancelled, refund ${FB2refund / 100} EGP) · FB3 ${await ref(FB3.id)} · FB4 ${await ref(FB4.id)} · FB5 ${await ref(FB5.id)} · FB6 ${await ref(FB6.id)} (past) · FB7 expired hold`,
    '',
    '## Hotels',
    `H1 Cairo Grand Hotel (R101-R108) · H2 Zamalek Garden Inn · H4 Luxor Riverside`,
    `Stays: HB1 ${await ref(HB1.id, ctx.m.HotelBooking)} (completed, no review) · HB2 ${await ref(HB2.id, ctx.m.HotelBooking)} · HB4 ${await ref(HB4.id, ctx.m.HotelBooking)} · HB5 ${await ref(HB5.id, ctx.m.HotelBooking)} · HB6 ${await ref(HB6.id, ctx.m.HotelBooking)} (cancelled) · HB3 expired hold · RV1 ${reviewIds.length} reviews`,
    '',
    '## Itineraries and blog',
    `I1-I5 (U1), I3c (U2's clone ${String(I3c.id)}), I6 (U5), I7 (U2). P1 draft ${P1}, P2 ${P2}, P3 ${P3}, P4-P14 "Luxor", P15 ${P15}. C1 ${C1.id}, C2 ${C2.id} (reported), C3 ${C3.id} (not reported).`,
    '',
    '## Inconsistencies and substitutions',
    ...(subs.length ? subs : ['None: the official reference data was complete.']),
    ...notes,
    '',
    'Run npm run seed:evaluation:refresh right before the slot: U4 lock, S1 session, HOLD-F5.',
  ];
  writeFileSync(resolve(FILES_DIR, 'SUMMARY.md'), lines.join('\n'));
  report.print();
  console.log(`\n${lines.join('\n')}\n`);
  log(`summary and IMG files in ${FILES_DIR}`);
}

// ---------- Re-applied right before the slot (U4, S1, HOLD-F5) ----------

async function refresh(ctx: Ctx, password: string) {
  const find = async (local: string) => {
    const user = await ctx.m.User.findOne({ email: email(local) }).lean();
    if (!user) throw new Error(`${email(local)} not found: run the full evaluation seed first`);
    return user._id.toString();
  };
  // U4: five failed logins, locked for the next 15 minutes.
  await ctx.m.User.updateOne({ email: email('u4.locked') }, { $set: { failedLoginAttempts: 5, lockedUntil: new Date(Date.now() + 15 * 60_000) } });

  // S1: a real U2 session whose last activity was 31 minutes ago.
  const U2 = await find('u2.traveler');
  const login = await ctx.auth.login({ email: email('u2.traveler'), password });
  if (login.kind !== 'SESSION') throw new Error('S1: U2 could not sign in');
  const session = await ctx.m.AuthSession.findOne({ userId: U2, revokedAt: null }).sort({ createdAt: -1 });
  await ctx.m.AuthSession.updateOne({ _id: session!._id }, { $set: { lastActivityAt: new Date(Date.now() - 31 * 60_000) } });

  // HOLD-F5: a fresh 10-minute Pending Payment hold on F5, by U1.
  const U1 = await find('u1.traveler');
  const f5 = await ctx.m.Flight.findOne({ flightNumber: 'NW501' }).lean<{ _id: Types.ObjectId; cabins: { _id: Types.ObjectId; cabinClass: string }[] }>();
  const hold = await ctx.flightCheckout.book(U1, {
    tripType: 'ONE_WAY',
    segments: [{ direction: 'OUTBOUND', flightId: f5!._id.toString(), cabinId: f5!.cabins.find((c) => c.cabinClass === 'ECONOMY')!._id.toString() }],
    passengers: [{ fullName: 'Laila Hassan', dateOfBirth: '1990-05-17', documentNumber: 'P12345678', passengerType: 'ADULT' }],
  });

  console.log([
    '',
    '[refresh] U4 locked for 15 minutes.',
    `[refresh] S1 (U2, idle 31 min): set these cookies on the frontend's origin, then open a signed-in page:`,
    `  access_token=${login.tokens.accessToken}`,
    `  refresh_token=${login.tokens.refreshToken}`,
    `[refresh] HOLD-F5: ${hold.id} holds a seat on NW501 until ${new Date(hold.holdExpiresAt).toISOString()}.`,
    '',
  ].join('\n'));
}

// ---------- FXF ----------

async function fx(ctx: Ctx, mode: 'fail' | 'restore') {
  if (mode === 'fail') {
    await ctx.m.ExchangeRate.deleteMany({});
    console.log('[fx] cached rates deleted. Set FX_RATES_URL=http://127.0.0.1:9 in backend/.env and restart the API: budgets now show the FX error. Undo with --fx-restore after removing it.');
    return;
  }
  const rates = await ctx.fx.getRates(new Date());
  console.log(rates ? `[fx] rates cached, rate date ${rates.rateDate}` : '[fx] the exchange-rate API is still unreachable');
}

main().catch((error: unknown) => {
  console.error(`[seed:evaluation] FAILED: ${(error as Error).stack ?? String(error)}`);
  process.exitCode = 1;
});
