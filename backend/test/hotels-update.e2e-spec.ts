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

interface ImageBody {
  id: string;
  url: string;
  mimeType: string;
}

const PASSWORD = 'secret123';
const ADMIN_EMAIL = 'admin@example.com';
const MODERATOR_EMAIL = 'hotel.mod@example.com';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32, 1),
]);
const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(32, 2),
]);
const NOT_AN_IMAGE = Buffer.from('<html><script>alert(1)</script></html>');

const pngFile = { filename: 'a.png', contentType: 'image/png' };

describe('PATCH /api/hotels/:id (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let uploadDir: string;
  let adminCookie: string;
  let moderatorCookie: string;
  let hotelId: string;
  let originalImages: ImageBody[];

  const http = () => request(testApp.app.getHttpServer());
  const patch = (id: unknown = hotelId, cookie = moderatorCookie) =>
    http().patch(`/api/hotels/${String(id)}`).set('Cookie', cookie);
  const update = (body: object, id: unknown = hotelId, cookie = moderatorCookie) =>
    patch(id, cookie).send(body);
  // GEN-03: removing photos must be confirmed with ?confirm=true.
  const confirmedPatch = () => patch().query({ confirm: 'true' });
  const confirmedUpdate = (body: object) => confirmedPatch().send(body);

  const loggedIn = async (email: string) => {
    const res = await http().post('/api/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  const storedHotel = (id: string = hotelId) =>
    connection.collection('hotels').findOne({ _id: new Types.ObjectId(id) });
  const storedFiles = () => readdir(uploadDir);

  const createHotel = async (name = 'Nile Palace') => {
    const res = await http()
      .post('/api/hotels')
      .set('Cookie', adminCookie)
      .field('name', name)
      .field('address', '1 Corniche El Nil')
      .field('cityId', 'cairo')
      .field('description', 'On the river')
      .field('starRating', '4')
      .field('amenities', 'wifi')
      .field('amenities', 'pool')
      .field('checkInTime', '14:00')
      .field('checkOutTime', '12:00')
      .attach('photos', PNG, pngFile)
      .attach('photos', JPEG, { filename: 'b.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(201);
    return res.body as { id: string; images: ImageBody[] };
  };

  const insertModerator = (
    email: string,
    providerId: Types.ObjectId,
    providerType: 'HOTEL' | 'AIRLINE' = 'HOTEL',
  ) =>
    insertUser(connection, {
      email,
      password: PASSWORD,
      role: providerType === 'HOTEL' ? 'HOTEL_MODERATOR' : 'AIRLINE_MODERATOR',
      moderatorAssignment: {
        providerType,
        providerId,
        assignedAt: new Date(),
        assignedBy: new Types.ObjectId(),
      },
    });

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'doomigo-hotel-update-'));
    process.env.UPLOAD_DIR = uploadDir;
    testApp = await createTestApp();
    connection = testApp.connection;
  });

  beforeEach(async () => {
    for (const name of ['users', 'auth_sessions', 'hotels']) {
      await connection.collection(name).deleteMany({});
    }
    await connection.collection<CityFixture>('cities').deleteMany({});
    await connection.collection<CityFixture>('cities').insertMany([
      { _id: 'cairo', name: 'Cairo', countryCode: 'EG', timeZone: 'Africa/Cairo' },
      { _id: 'paris', name: 'Paris', countryCode: 'FR', timeZone: 'Europe/Paris' },
      { _id: 'nowhere', name: 'Nowhere', countryCode: 'JP', timeZone: null },
    ]);
    for (const file of await storedFiles()) {
      await rm(join(uploadDir, file));
    }

    await insertUser(connection, { email: ADMIN_EMAIL, password: PASSWORD, role: 'ADMIN' });
    adminCookie = await loggedIn(ADMIN_EMAIL);

    const hotel = await createHotel();
    hotelId = hotel.id;
    originalImages = hotel.images;
    await insertModerator(MODERATOR_EMAIL, new Types.ObjectId(hotelId));
    moderatorCookie = await loggedIn(MODERATOR_EMAIL);
  });

  afterAll(async () => {
    await testApp?.close();
    delete process.env.UPLOAD_DIR;
    await rm(uploadDir, { recursive: true, force: true });
  });

  describe('profile fields', () => {
    it('updates every text field together and returns the hotel', async () => {
      const res = await update({
        name: 'Nile Grand',
        address: '2 Corniche El Nil',
        description: 'Newly renovated',
        starRating: 5,
        amenities: ['gym'],
      });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: hotelId,
        name: 'Nile Grand',
        address: '2 Corniche El Nil',
        cityId: 'cairo',
        countryCode: 'EG',
        description: 'Newly renovated',
        starRating: 5,
        amenities: ['gym'],
        images: originalImages,
        timeZone: 'Africa/Cairo',
        checkInTime: '14:00',
        checkOutTime: '12:00',
        avgRating: 0,
        reviewCount: 0,
        isActive: true,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
      expect(await storedHotel()).toEqual(
        expect.objectContaining({
          name: 'Nile Grand',
          address: '2 Corniche El Nil',
          description: 'Newly renovated',
          starRating: 5,
          amenities: ['gym'],
        }),
      );
    });

    it.each([
      ['name', 'Nile Grand', { address: '1 Corniche El Nil', starRating: 4 }],
      ['address', '9 New Street', { name: 'Nile Palace', starRating: 4 }],
      ['description', 'Updated', { name: 'Nile Palace', starRating: 4 }],
      ['starRating', 2, { name: 'Nile Palace', description: 'On the river' }],
      ['amenities', ['spa'], { name: 'Nile Palace', starRating: 4 }],
    ])('updates only %s when it is the only field sent', async (field, value, others) => {
      const res = await update({ [field]: value });

      expect(res.status).toBe(200);
      expect(await storedHotel()).toEqual(
        expect.objectContaining({ [field]: value, ...others }),
      );
      expect(res.body.images).toEqual(originalImages);
    });

    it('trims text and normalizes amenities', async () => {
      const res = await update({
        name: '  Nile Grand  ',
        amenities: [' WiFi ', 'wifi', 'POOL'],
      });

      expect(res.status).toBe(200);
      expect(res.body.name).toBe('Nile Grand');
      expect(res.body.amenities).toEqual(['wifi', 'pool']);
    });

    it('clears amenities with an empty list and description with an empty string', async () => {
      const res = await update({ amenities: [], description: '' });

      expect(res.status).toBe(200);
      expect(res.body.amenities).toEqual([]);
      expect(res.body.description).toBe('');
    });

    it('accepts multipart fields without files', async () => {
      const res = await patch().field('starRating', '3').field('amenities', 'gym');

      expect(res.status).toBe(200);
      expect(res.body.starRating).toBe(3);
      expect(res.body.amenities).toEqual(['gym']);
    });

    it('shows the changes on the hotel details', async () => {
      expect((await update({ name: 'Nile Grand', starRating: 5 })).status).toBe(200);

      const res = await http().get(`/api/hotels/${hotelId}`);

      expect(res.status).toBe(200);
      expect(res.body.name).toBe('Nile Grand');
      expect(res.body.starRating).toBe(5);
    });

    it('leaves server-controlled data alone', async () => {
      const policy = {
        version: 1,
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        refundable: true,
        tiers: [],
      };
      await connection
        .collection('hotels')
        .updateOne(
          { _id: new Types.ObjectId(hotelId) },
          { $set: { avgRating: 4.5, reviewCount: 8, cancellationPolicy: policy } },
        );

      const res = await update({ name: 'Nile Grand' });

      expect(res.status).toBe(200);
      expect(res.body.avgRating).toBe(4.5);
      expect(await storedHotel()).toEqual(
        expect.objectContaining({
          avgRating: 4.5,
          reviewCount: 8,
          cancellationPolicy: policy,
          checkInTime: '14:00',
          checkOutTime: '12:00',
          isActive: true,
        }),
      );
    });
  });

  describe('city and country', () => {
    it('moves the hotel to the new city, country and time zone', async () => {
      const res = await update({ cityId: 'paris' });

      expect(res.status).toBe(200);
      expect(res.body.cityId).toBe('paris');
      expect(res.body.countryCode).toBe('FR');
      expect(res.body.timeZone).toBe('Europe/Paris');
      expect(await storedHotel()).toEqual(
        expect.objectContaining({ cityId: 'paris', timeZone: 'Europe/Paris' }),
      );
    });

    it('accepts a time zone for a city that has none', async () => {
      const res = await update({ cityId: 'nowhere', timeZone: 'Asia/Tokyo' });

      expect(res.status).toBe(200);
      expect(res.body.countryCode).toBe('JP');
      expect(res.body.timeZone).toBe('Asia/Tokyo');
    });

    it('rejects a city with no time zone when none is supplied', async () => {
      const res = await update({ cityId: 'nowhere' });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.timeZone.length).toBeGreaterThan(0);
      expect((await storedHotel())?.cityId).toBe('cairo');
    });

    it('rejects an unknown city', async () => {
      const res = await update({ cityId: 'atlantis', name: 'Nile Grand' });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.cityId.length).toBeGreaterThan(0);
      expect(await storedHotel()).toEqual(
        expect.objectContaining({ cityId: 'cairo', name: 'Nile Palace' }),
      );
    });

    it('rejects a time zone sent without a city', async () => {
      const res = await update({ timeZone: 'Europe/Paris' });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.timeZone.length).toBeGreaterThan(0);
      expect((await storedHotel())?.timeZone).toBe('Africa/Cairo');
    });
  });

  describe('photos', () => {
    it('adds photos after the existing ones, with other fields', async () => {
      const res = await patch()
        .field('name', 'Nile Grand')
        .attach('photos', PNG, pngFile);

      expect(res.status).toBe(200);
      expect(res.body.name).toBe('Nile Grand');
      expect(res.body.images).toHaveLength(3);
      expect(res.body.images.slice(0, 2)).toEqual(originalImages);
      expect(res.body.images[2]).toEqual({
        id: expect.any(String),
        url: expect.any(String),
        mimeType: 'image/png',
        sizeBytes: PNG.length,
        uploadedAt: expect.any(String),
      });
      expect(await storedFiles()).toHaveLength(3);

      const photo = await http().get(res.body.images[2].url as string);
      expect(photo.status).toBe(200);
      expect(photo.headers['content-type']).toMatch(/image\/png/);
    });

    it('removes a photo and its stored file', async () => {
      const [removed, kept] = originalImages;
      expect((await http().get(removed.url)).status).toBe(200);

      const res = await confirmedUpdate({ removePhotoIds: [removed.id] });

      expect(res.status).toBe(200);
      expect(res.body.images).toEqual([kept]);
      expect((await http().get(removed.url)).status).toBe(404);
      expect((await http().get(kept.url)).status).toBe(200);
      expect(await storedFiles()).toHaveLength(1);
      expect((await storedHotel())?.images).toHaveLength(1);
    });

    it('accepts one photo id sent as a single multipart value', async () => {
      const res = await confirmedPatch().field('removePhotoIds', originalImages[0].id);

      expect(res.status).toBe(200);
      expect(res.body.images).toEqual([originalImages[1]]);
    });

    it('adds and removes photos in one request', async () => {
      const res = await confirmedPatch()
        .field('removePhotoIds', originalImages[0].id)
        .attach('photos', PNG, pngFile);

      expect(res.status).toBe(200);
      expect(res.body.images).toHaveLength(2);
      expect(res.body.images[0]).toEqual(originalImages[1]);
      expect(await storedFiles()).toHaveLength(2);
    });

    it('accepts exactly the photo limit in total', async () => {
      let req = patch();
      for (let i = 0; i < MAX_IMAGES_PER_ENTITY - originalImages.length; i++) {
        req = req.attach('photos', PNG, pngFile);
      }

      const res = await req;

      expect(res.status).toBe(200);
      expect(res.body.images).toHaveLength(MAX_IMAGES_PER_ENTITY);
    });

    it('rejects going over the photo limit in total and stores nothing', async () => {
      let req = patch();
      for (let i = 0; i <= MAX_IMAGES_PER_ENTITY - originalImages.length; i++) {
        req = req.attach('photos', PNG, pngFile);
      }

      const res = await req;

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('IMAGE_LIMIT_REACHED');
      expect(await storedFiles()).toHaveLength(originalImages.length);
      expect((await storedHotel())?.images).toHaveLength(originalImages.length);
    });

    it('counts removals towards the limit', async () => {
      let req = confirmedPatch().field('removePhotoIds', originalImages[0].id);
      for (let i = 0; i <= MAX_IMAGES_PER_ENTITY - originalImages.length; i++) {
        req = req.attach('photos', PNG, pngFile);
      }

      const res = await req;

      expect(res.status).toBe(200);
      expect(res.body.images).toHaveLength(MAX_IMAGES_PER_ENTITY);
    });

    it.each([
      ['a photo id not on this hotel', () => new Types.ObjectId().toString()],
      ['a malformed photo id', () => 'not-an-id'],
    ])('rejects %s and changes nothing', async (_label, id) => {
      const res = await confirmedUpdate({ name: 'Nile Grand', removePhotoIds: [id()] });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.removePhotoIds.length).toBeGreaterThan(0);
      expect(await storedHotel()).toEqual(expect.objectContaining({ name: 'Nile Palace' }));
      expect((await storedHotel())?.images).toHaveLength(2);
      expect(await storedFiles()).toHaveLength(2);
    });

    it("rejects removing another hotel's photo", async () => {
      const other = await createHotel('Other');

      const res = await confirmedUpdate({ removePhotoIds: [other.images[0].id] });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect((await http().get(other.images[0].url)).status).toBe(200);
    });

    describe('removal confirmation (GEN-03)', () => {
      const expectUnchanged = async () => {
        const stored = await storedHotel();
        expect(stored?.name).toBe('Nile Palace');
        expect(stored?.images).toHaveLength(originalImages.length);
        expect(await storedFiles()).toHaveLength(originalImages.length);
        for (const image of originalImages) {
          expect((await http().get(image.url)).status).toBe(200);
        }
      };

      it.each([
        ['without confirm', {}],
        ['with confirm=false', { confirm: 'false' }],
      ])('refuses to remove a photo %s and changes nothing', async (_label, query) => {
        const res = await patch()
          .query(query)
          .send({ removePhotoIds: [originalImages[0].id] });

        expect(res.status).toBe(400);
        expect(res.body).toEqual({
          statusCode: 400,
          code: 'CONFIRMATION_REQUIRED',
          message: expect.stringContaining('confirm=true'),
        });
        await expectUnchanged();
      });

      it('applies no other change or upload from an unconfirmed removal', async () => {
        const res = await patch()
          .field('name', 'Nile Grand')
          .field('removePhotoIds', originalImages[0].id)
          .attach('photos', PNG, pngFile);

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('CONFIRMATION_REQUIRED');
        await expectUnchanged();
      });

      it('rejects a confirm value that is not true or false', async () => {
        const res = await patch()
          .query({ confirm: 'yes' })
          .send({ removePhotoIds: [originalImages[0].id] });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
        expect(res.body.details.confirm.length).toBeGreaterThan(0);
        await expectUnchanged();
      });

      it('does not ask for confirmation when nothing is removed', async () => {
        const res = await patch().field('name', 'Nile Grand').attach('photos', PNG, pngFile);

        expect(res.status).toBe(200);
        expect(res.body.name).toBe('Nile Grand');
        expect(res.body.images).toHaveLength(originalImages.length + 1);
      });
    });

    it('rejects a file whose bytes are not an image and changes nothing', async () => {
      const res = await patch()
        .field('name', 'Nile Grand')
        .attach('photos', NOT_AN_IMAGE, pngFile);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.photos.length).toBeGreaterThan(0);
      expect((await storedHotel())?.name).toBe('Nile Palace');
      expect(await storedFiles()).toHaveLength(2);
    });

    it('rejects an oversized photo', async () => {
      const oversized = Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES)]);

      const res = await patch().attach('photos', oversized, pngFile);

      expect(res.status).toBe(413);
      expect((await storedHotel())?.images).toHaveLength(2);
      expect(await storedFiles()).toHaveLength(2);
    });

    it('stores nothing when another field is invalid', async () => {
      const res = await patch().field('cityId', 'atlantis').attach('photos', PNG, pngFile);

      expect(res.status).toBe(400);
      expect(res.body.details.cityId.length).toBeGreaterThan(0);
      expect(await storedFiles()).toHaveLength(2);
    });

    it('keeps stored files and the hotel consistent under parallel photo changes', async () => {
      const responses = await Promise.all(
        Array.from({ length: 5 }, () => patch().attach('photos', PNG, pngFile)),
      );

      for (const res of responses) {
        expect([200, 409]).toContain(res.status);
        if (res.status === 409) expect(res.body.code).toBe('HOTEL_PHOTOS_CHANGED');
      }
      const succeeded = responses.filter((res) => res.status === 200).length;
      expect(succeeded).toBeGreaterThan(0);
      const images = (await storedHotel())?.images as unknown[];
      expect(images).toHaveLength(originalImages.length + succeeded);
      expect(await storedFiles()).toHaveLength(originalImages.length + succeeded);
    });
  });

  describe('authorization and ownership', () => {
    it('requires an authenticated session', async () => {
      const res = await http().patch(`/api/hotels/${hotelId}`).send({ name: 'Hacked' });

      expect(res.status).toBe(401);
      expect((await storedHotel())?.name).toBe('Nile Palace');
    });

    it.each([
      ['a traveler', 'TRAVELER'],
      ['another admin', 'ADMIN'],
    ])('forbids %s', async (_label, role) => {
      await insertUser(connection, { email: 'other@example.com', password: PASSWORD, role });

      const res = await update(
        { name: 'Hacked' },
        hotelId,
        await loggedIn('other@example.com'),
      );

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect((await storedHotel())?.name).toBe('Nile Palace');
    });

    it('forbids the admin who created the hotel', async () => {
      const res = await update({ name: 'Hacked' }, hotelId, adminCookie);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });

    it('forbids an airline moderator even with the same provider id', async () => {
      await insertModerator('airline.mod@example.com', new Types.ObjectId(hotelId), 'AIRLINE');

      const res = await update(
        { name: 'Hacked' },
        hotelId,
        await loggedIn('airline.mod@example.com'),
      );

      expect(res.status).toBe(403);
      expect((await storedHotel())?.name).toBe('Nile Palace');
    });

    it("forbids a moderator from editing another hotel's profile", async () => {
      const other = await createHotel('Other');

      const res = await update({ name: 'Hacked' }, other.id);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect((await storedHotel(other.id))?.name).toBe('Other');
    });

    it('stores no photos from a forbidden request', async () => {
      const other = await createHotel('Other');
      const before = await storedFiles();

      const res = await patch(other.id).attach('photos', PNG, pngFile);

      expect(res.status).toBe(403);
      expect(await storedFiles()).toEqual(before);
    });

    it.each([
      ['an unknown hotel id', () => new Types.ObjectId().toString()],
      ['a malformed hotel id', () => 'not-an-id'],
    ])('gives a moderator 403 for %s', async (_label, id) => {
      const res = await update({ name: 'Hacked' }, id());

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });

    it("returns 404 when the moderator's own hotel is inactive", async () => {
      await connection
        .collection('hotels')
        .updateOne({ _id: new Types.ObjectId(hotelId) }, { $set: { isActive: false } });

      const res = await update({ name: 'Hacked' });

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect((await storedHotel())?.name).toBe('Nile Palace');
    });
  });

  describe('validation', () => {
    it('rejects an empty body', async () => {
      const res = await update({});

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(Object.keys(res.body.details).length).toBeGreaterThan(0);
    });

    it.each([
      ['name', { name: null }],
      ['name', { name: '   ' }],
      ['name', { name: 42 }],
      ['address', { address: null }],
      ['address', { address: '' }],
      ['cityId', { cityId: null }],
      ['cityId', { cityId: '' }],
      ['cityId', { cityId: { $ne: null } }],
      ['description', { description: null }],
      ['description', { description: 42 }],
      ['starRating', { starRating: null }],
      ['starRating', { starRating: 0 }],
      ['starRating', { starRating: 6 }],
      ['starRating', { starRating: 4.5 }],
      ['starRating', { starRating: 'five' }],
      ['amenities', { amenities: null }],
      ['amenities', { amenities: 42 }],
      ['amenities', { amenities: [''] }],
      ['amenities', { amenities: [42] }],
      ['timeZone', { cityId: 'paris', timeZone: 'Mars/Olympus' }],
      ['timeZone', { cityId: 'paris', timeZone: null }],
      ['removePhotoIds', { removePhotoIds: null }],
      ['removePhotoIds', { removePhotoIds: 42 }],
    ])('rejects an invalid %s: %j', async (field, body) => {
      const res = await update(body);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details[field].length).toBeGreaterThan(0);
      expect(await storedHotel()).toEqual(
        expect.objectContaining({ name: 'Nile Palace', cityId: 'cairo' }),
      );
    });

    it.each([
      ['avgRating', 5],
      ['reviewCount', 100],
      ['isActive', false],
      ['cancellationPolicy', { refundable: true }],
      ['images', []],
      ['countryCode', 'FR'],
      ['checkInTime', '10:00'],
      ['checkOutTime', '10:00'],
      ['houseRules', 'None'],
    ])('rejects the field %s and changes nothing', async (field, value) => {
      const before = await storedHotel();

      const res = await update({ name: 'Nile Grand', [field]: value });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(await storedHotel()).toEqual(before);
    });
  });
});
