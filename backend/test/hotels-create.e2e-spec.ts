import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Connection, Types } from 'mongoose';
import request from 'supertest';

import {
  MAX_IMAGES_PER_ENTITY,
  MAX_IMAGE_BYTES,
} from '../src/config/business.constants';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

interface CityFixture {
  _id: string;
  name: string;
  countryCode: string;
  timeZone: string | null;
}

const PASSWORD = 'secret123';
const ADMIN_EMAIL = 'admin@example.com';
const TRAVELER_EMAIL = 'traveler@example.com';
const AIRLINE_MOD_EMAIL = 'airline.mod@example.com';
const HOTEL_MOD_EMAIL = 'hotel.mod@example.com';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32, 1),
]);
const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(32, 2),
]);
const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x24, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP'),
  Buffer.alloc(32, 3),
]);
const NOT_AN_IMAGE = Buffer.from('<html><script>alert(1)</script></html>');

const VALID_HOTEL = {
  name: 'Nile Palace',
  address: '1 Corniche El Nil',
  cityId: 'cairo',
  checkInTime: '14:00',
  checkOutTime: '12:00',
};

const assignment = (providerType: 'AIRLINE' | 'HOTEL') => ({
  providerType,
  providerId: new Types.ObjectId(),
  assignedAt: new Date(),
  assignedBy: new Types.ObjectId(),
});

describe('POST /api/hotels (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let uploadDir: string;
  let adminCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const post = (cookie = adminCookie) =>
    http().post('/api/hotels').set('Cookie', cookie);
  const createJson = (body: object, cookie = adminCookie) =>
    post(cookie).send(body);

  const withFields = (fields: Record<string, string> = VALID_HOTEL) => {
    let req = post();
    for (const [key, value] of Object.entries(fields)) {
      req = req.field(key, value);
    }
    return req;
  };

  const loggedIn = async (email: string) => {
    const res = await http().post('/api/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  const hotelCount = () => connection.collection('hotels').countDocuments();
  const storedFiles = () => readdir(uploadDir);

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'doomigo-hotels-'));
    process.env.UPLOAD_DIR = uploadDir;
    testApp = await createTestApp();
    connection = testApp.connection;
  });

  beforeEach(async () => {
    await connection.collection('users').deleteMany({});
    await connection.collection('auth_sessions').deleteMany({});
    await connection.collection('hotels').deleteMany({});
    await connection.collection<CityFixture>('cities').deleteMany({});
    await connection.collection<CityFixture>('cities').insertMany([
      { _id: 'cairo', name: 'Cairo', countryCode: 'EG', timeZone: 'Africa/Cairo' },
      { _id: 'nowhere', name: 'Nowhere', countryCode: 'FR', timeZone: null },
    ]);
    for (const file of await storedFiles()) {
      await rm(join(uploadDir, file));
    }

    await insertUser(connection, { email: ADMIN_EMAIL, password: PASSWORD, role: 'ADMIN' });
    await insertUser(connection, { email: TRAVELER_EMAIL, password: PASSWORD });
    await insertUser(connection, {
      email: AIRLINE_MOD_EMAIL,
      password: PASSWORD,
      role: 'AIRLINE_MODERATOR',
      moderatorAssignment: assignment('AIRLINE'),
    });
    await insertUser(connection, {
      email: HOTEL_MOD_EMAIL,
      password: PASSWORD,
      role: 'HOTEL_MODERATOR',
      moderatorAssignment: assignment('HOTEL'),
    });
    adminCookie = await loggedIn(ADMIN_EMAIL);
  });

  afterAll(async () => {
    await testApp?.close();
    delete process.env.UPLOAD_DIR;
    await rm(uploadDir, { recursive: true, force: true });
  });

  describe('successful creation', () => {
    it('creates a full hotel profile with photos', async () => {
      const res = await withFields({
        ...VALID_HOTEL,
        description: 'On the river',
        starRating: '4',
      })
        .field('amenities', 'wifi')
        .field('amenities', 'pool')
        .attach('photos', PNG, { filename: 'a.png', contentType: 'image/png' })
        .attach('photos', JPEG, { filename: 'b.jpg', contentType: 'image/jpeg' });

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        name: 'Nile Palace',
        address: '1 Corniche El Nil',
        cityId: 'cairo',
        countryCode: 'EG',
        description: 'On the river',
        starRating: 4,
        amenities: ['wifi', 'pool'],
        images: [
          expect.objectContaining({ mimeType: 'image/png', sizeBytes: PNG.length }),
          expect.objectContaining({ mimeType: 'image/jpeg', sizeBytes: JPEG.length }),
        ],
        timeZone: 'Africa/Cairo',
        checkInTime: '14:00',
        checkOutTime: '12:00',
        avgRating: 0,
        reviewCount: 0,
        isActive: true,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });

      const stored = await connection
        .collection('hotels')
        .findOne({ _id: new Types.ObjectId(res.body.id as string) });
      expect(stored).toEqual(
        expect.objectContaining({
          name: 'Nile Palace',
          cityId: 'cairo',
          starRating: 4,
          cancellationPolicy: null,
          isActive: true,
        }),
      );
      expect(stored?.images).toHaveLength(2);
      expect(await storedFiles()).toHaveLength(2);
    });

    it('creates a hotel from a minimal JSON body', async () => {
      const res = await createJson(VALID_HOTEL);

      expect(res.status).toBe(201);
      expect(res.body.images).toEqual([]);
      expect(res.body.amenities).toEqual([]);
      expect(res.body.countryCode).toBe('EG');
      expect(await hotelCount()).toBe(1);
    });

    it('serves a stored photo at its url and never exposes the storage key', async () => {
      const res = await withFields().attach('photos', PNG, {
        filename: 'a.png',
        contentType: 'image/png',
      });

      expect(res.status).toBe(201);
      const [image] = res.body.images as Record<string, unknown>[];
      expect(image).toEqual({
        id: expect.any(String),
        url: expect.stringMatching(/^\/uploads\/[0-9a-f-]{36}\.png$/),
        mimeType: 'image/png',
        sizeBytes: PNG.length,
        uploadedAt: expect.any(String),
      });

      // Served by the shared GEN-08 static route, outside /api.
      const photo = await http().get(image.url as string);
      expect(photo.status).toBe(200);
      expect(photo.headers['content-type']).toMatch(/image\/png/);
      expect(photo.headers['x-content-type-options']).toBe('nosniff');
      expect(Buffer.compare(photo.body as Buffer, PNG)).toBe(0);
    });

    it('trims text and normalizes amenities', async () => {
      const res = await createJson({
        ...VALID_HOTEL,
        name: '  Nile Palace  ',
        amenities: [' WiFi ', 'wifi', 'POOL'],
      });

      expect(res.status).toBe(201);
      expect(res.body.name).toBe('Nile Palace');
      expect(res.body.amenities).toEqual(['wifi', 'pool']);
    });

    it('accepts a single amenity sent as one multipart value', async () => {
      const res = await withFields().field('amenities', 'gym');

      expect(res.status).toBe(201);
      expect(res.body.amenities).toEqual(['gym']);
    });

    it('defaults the time zone to the city and allows an override', async () => {
      const defaulted = await createJson(VALID_HOTEL);
      expect(defaulted.body.timeZone).toBe('Africa/Cairo');

      const overridden = await createJson({ ...VALID_HOTEL, timeZone: 'Europe/Paris' });
      expect(overridden.status).toBe(201);
      expect(overridden.body.timeZone).toBe('Europe/Paris');
    });

    it('uses a supplied time zone when the city has none', async () => {
      const res = await createJson({
        ...VALID_HOTEL,
        cityId: 'nowhere',
        timeZone: 'Europe/Paris',
      });

      expect(res.status).toBe(201);
      expect(res.body.countryCode).toBe('FR');
      expect(res.body.timeZone).toBe('Europe/Paris');
    });
  });

  describe('authorization', () => {
    it('requires an authenticated session', async () => {
      const res = await http().post('/api/hotels').send(VALID_HOTEL);

      expect(res.status).toBe(401);
      expect(await hotelCount()).toBe(0);
    });

    it.each([
      ['a traveler', TRAVELER_EMAIL],
      ['an airline moderator', AIRLINE_MOD_EMAIL],
      ['a hotel moderator', HOTEL_MOD_EMAIL],
    ])('forbids %s from creating a hotel', async (_label, email) => {
      const res = await createJson(VALID_HOTEL, await loggedIn(email));

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(await hotelCount()).toBe(0);
    });
  });

  describe('validation', () => {
    it.each([
      ['name', { name: undefined }],
      ['name', { name: '   ' }],
      ['name', { name: 42 }],
      ['address', { address: undefined }],
      ['address', { address: '' }],
      ['cityId', { cityId: undefined }],
      ['cityId', { cityId: '' }],
      ['cityId', { cityId: { $ne: null } }],
      ['cityId', { cityId: 'atlantis' }],
      ['description', { description: 42 }],
      ['starRating', { starRating: 0 }],
      ['starRating', { starRating: 6 }],
      ['starRating', { starRating: 4.5 }],
      ['starRating', { starRating: 'five' }],
      ['amenities', { amenities: 42 }],
      ['amenities', { amenities: [''] }],
      ['amenities', { amenities: [42] }],
      ['checkInTime', { checkInTime: undefined }],
      ['checkInTime', { checkInTime: '25:00' }],
      ['checkOutTime', { checkOutTime: undefined }],
      ['checkOutTime', { checkOutTime: 'noon' }],
      ['timeZone', { timeZone: 'Mars/Olympus' }],
    ])('rejects an invalid %s: %j', async (field, override) => {
      const res = await createJson({ ...VALID_HOTEL, ...override });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details[field].length).toBeGreaterThan(0);
      expect(await hotelCount()).toBe(0);
    });

    it('rejects a city with no time zone when none is supplied', async () => {
      const res = await createJson({ ...VALID_HOTEL, cityId: 'nowhere' });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.timeZone.length).toBeGreaterThan(0);
      expect(await hotelCount()).toBe(0);
    });

    it.each([
      ['avgRating', 5],
      ['reviewCount', 100],
      ['isActive', false],
      ['cancellationPolicy', { refundable: true }],
      ['images', []],
      ['countryCode', 'EG'],
    ])('rejects the server-controlled field %s', async (field, value) => {
      const res = await createJson({ ...VALID_HOTEL, [field]: value });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(await hotelCount()).toBe(0);
    });
  });

  describe('photos', () => {
    it('rejects a file whose bytes are not an image, whatever it claims to be', async () => {
      const res = await withFields().attach('photos', NOT_AN_IMAGE, {
        filename: 'photo.png',
        contentType: 'image/png',
      });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.photos.length).toBeGreaterThan(0);
      expect(await hotelCount()).toBe(0);
      expect(await storedFiles()).toEqual([]);
    });

    it('rejects a WEBP photo: only JPG and PNG are accepted (GEN-08)', async () => {
      const res = await withFields().attach('photos', WEBP, {
        filename: 'c.webp',
        contentType: 'image/webp',
      });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.photos).toEqual(['Only JPG or PNG images are allowed']);
      expect(await hotelCount()).toBe(0);
      expect(await storedFiles()).toEqual([]);
    });

    it('stores nothing when only some of the photos are valid', async () => {
      const res = await withFields()
        .attach('photos', PNG, { filename: 'a.png', contentType: 'image/png' })
        .attach('photos', NOT_AN_IMAGE, { filename: 'b.png', contentType: 'image/png' });

      expect(res.status).toBe(400);
      expect(await hotelCount()).toBe(0);
      expect(await storedFiles()).toEqual([]);
    });

    it('rejects more photos than the limit', async () => {
      let req = withFields();
      for (let i = 0; i <= MAX_IMAGES_PER_ENTITY; i++) {
        req = req.attach('photos', PNG, { filename: `${i}.png`, contentType: 'image/png' });
      }

      const res = await req;

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.photos.length).toBeGreaterThan(0);
      expect(await hotelCount()).toBe(0);
      expect(await storedFiles()).toEqual([]);
    });

    it('accepts exactly the photo limit', async () => {
      let req = withFields();
      for (let i = 0; i < MAX_IMAGES_PER_ENTITY; i++) {
        req = req.attach('photos', PNG, { filename: `${i}.png`, contentType: 'image/png' });
      }

      const res = await req;

      expect(res.status).toBe(201);
      expect(res.body.images).toHaveLength(MAX_IMAGES_PER_ENTITY);
    });

    it('rejects an oversized photo', async () => {
      const oversized = Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES)]);

      const res = await withFields().attach('photos', oversized, {
        filename: 'big.png',
        contentType: 'image/png',
      });

      expect(res.status).toBe(413);
      expect(res.body.code).toBe('FILE_TOO_LARGE');
      expect(await hotelCount()).toBe(0);
      expect(await storedFiles()).toEqual([]);
    });

    it('stores nothing when the rest of the request is invalid', async () => {
      const res = await withFields({ ...VALID_HOTEL, cityId: 'atlantis' }).attach('photos', PNG, {
        filename: 'a.png',
        contentType: 'image/png',
      });

      expect(res.status).toBe(400);
      expect(res.body.details.cityId.length).toBeGreaterThan(0);
      expect(await storedFiles()).toEqual([]);
    });
  });
});
