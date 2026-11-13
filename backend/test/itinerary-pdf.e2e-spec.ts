// Black-box tests for exporting or printing an itinerary as PDF (ITN-28). The PDF's text is
// read back with pdf-parse so the tests check what the user would actually see.
import { Connection, Types } from 'mongoose';
import { PDFParse } from 'pdf-parse';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

interface CountryFixture {
  _id: string;
  name: string;
  currency: string;
}

interface CityFixture {
  _id: string;
  name: string;
  countryCode: string;
  timeZone: string | null;
}

const PASSWORD = 'secret123';

// supertest buffers application/pdf as a Buffer only with an explicit parser.
const binary = (
  res: request.Response,
  done: (err: Error | null, body: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
};

const pdfText = async (
  pdf: Buffer,
): Promise<{ text: string; pages: number }> => {
  const parser = new PDFParse({ data: new Uint8Array(pdf) });
  try {
    const result = await parser.getText();
    return { text: result.text.replace(/[ \t]+/g, ' '), pages: result.total };
  } finally {
    await parser.destroy();
  }
};

describe('Itinerary PDF export ITN-28 (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;

  const http = () => request(testApp.app.getHttpServer());
  const itineraries = () => connection.collection('itineraries');

  const signIn = async (email: string) => {
    await insertUser(connection, { email, password: PASSWORD });
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  const exportPdf = (id: string, cookie?: string) => {
    const req = http()
      .get(`/api/itineraries/${id}/pdf`)
      .buffer(true)
      .parse(binary);
    return cookie ? req.set('Cookie', cookie) : req;
  };

  const createItinerary = async (cookie: string, body: object = {}) => {
    const res = await http()
      .post('/api/itineraries')
      .set('Cookie', cookie)
      .send({
        title: 'Cairo & Dubai',
        countryIds: ['EG', 'AE'],
        startDate: '2026-12-01',
        ...body,
      });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const addDay = async (id: string, cityId: string, notes?: string) => {
    const res = await http()
      .post(`/api/itineraries/${id}/days`)
      .set('Cookie', owner)
      .send({ cityId, notes });
    expect(res.status).toBe(201);
    return res.body.days[res.body.days.length - 1].id as string;
  };

  let owner: string;
  let other: string;

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
  });

  beforeEach(async () => {
    await connection.collection('users').deleteMany({});
    await connection.collection('auth_sessions').deleteMany({});
    await itineraries().deleteMany({});
    await connection.collection<CountryFixture>('countries').deleteMany({});
    await connection.collection<CountryFixture>('countries').insertMany([
      { _id: 'EG', name: 'Egypt', currency: 'EGP' },
      { _id: 'AE', name: 'United Arab Emirates', currency: 'AED' },
    ]);
    await connection.collection<CityFixture>('cities').deleteMany({});
    await connection.collection<CityFixture>('cities').insertMany([
      {
        _id: 'cairo',
        name: 'Cairo',
        countryCode: 'EG',
        timeZone: 'Africa/Cairo',
      },
      {
        _id: 'dubai',
        name: 'Dubai',
        countryCode: 'AE',
        timeZone: 'Asia/Dubai',
      },
    ]);
    owner = await signIn('owner@example.com');
    other = await signIn('other@example.com');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('requires a session', async () => {
    const id = await createItinerary(owner);

    const res = await http().get(`/api/itineraries/${id}/pdf`);

    expect(res.status).toBe(401);
    expect(res.headers['content-type']).toMatch(/application\/json/);
  });

  it('returns 404 for a malformed or unknown id', async () => {
    for (const id of ['not-an-id', new Types.ObjectId().toString()]) {
      const res = await http()
        .get(`/api/itineraries/${id}/pdf`)
        .set('Cookie', owner);
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    }
  });

  it("returns 404 for another user's itinerary, even a public one", async () => {
    const id = await createItinerary(owner);
    const otherRes = () =>
      http().get(`/api/itineraries/${id}/pdf`).set('Cookie', other);

    expect((await otherRes()).status).toBe(404);
    await itineraries().updateOne(
      { _id: new Types.ObjectId(id) },
      { $set: { visibility: 'PUBLIC', publishedAt: new Date() } },
    );
    const res = await otherRes();
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
  });

  it('exports the full itinerary as an inline PDF', async () => {
    const id = await createItinerary(owner, { title: 'Cairo & Dubai: Winter' });
    const day1 = await addDay(id, 'cairo', 'Arrive early');
    await addDay(id, 'cairo');
    const day3 = await addDay(id, 'dubai');
    const activity = await http()
      .post(`/api/itineraries/${id}/days/${day1}/activities`)
      .set('Cookie', owner)
      .send({
        title: 'Giza Pyramids',
        description: 'Inside ticket',
        startTime: '09:00',
        cost: { amountMinor: 70000, currency: 'EGP' },
      });
    expect(activity.status).toBe(201);
    const transport = await http()
      .post(`/api/itineraries/${id}/transport-costs`)
      .set('Cookie', owner)
      .send({
        fromCityId: 'cairo',
        toCityId: 'dubai',
        dayId: day3,
        mode: 'FLIGHT',
        description: 'Morning flight',
        amountMinor: 1200000,
        currency: 'EGP',
      });
    expect(transport.status).toBe(201);
    // There is no budget-entry route yet, so one is stored directly.
    await itineraries().updateOne(
      { _id: new Types.ObjectId(id), 'days._id': new Types.ObjectId(day3) },
      {
        $set: {
          'days.$.budgetEntries': [
            {
              _id: new Types.ObjectId(),
              category: 'FOOD',
              description: 'Dinner',
              amountMinor: 17900,
              currency: 'AED',
            },
          ],
        },
      },
    );

    const res = await exportPdf(id, owner);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe(
      'inline; filename="cairo-dubai-winter.pdf"',
    );
    expect(res.headers['cache-control']).toBe('no-store');
    const pdf = res.body as Buffer;
    expect(Number(res.headers['content-length'])).toBe(pdf.length);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const { text, pages } = await pdfText(pdf);
    expect(pages).toBe(1);
    for (const expected of [
      'Cairo & Dubai: Winter',
      'Countries: Egypt, United Arab Emirates',
      'Dates: Tue, 1 Dec 2026 - Thu, 3 Dec 2026 (3 days)',
      'Visibility: Private',
      'Day 1 · Tue, 1 Dec 2026 · Cairo',
      'Arrive early',
      '09:00 Giza Pyramids (EGP 700.00)',
      'Inside ticket',
      'Day 2 · Wed, 2 Dec 2026 · Cairo',
      'Day 3 · Thu, 3 Dec 2026 · Dubai',
      'Food · Dinner · AED 179.00',
      'Cairo to Dubai · Flight · Day 3 · Morning flight · EGP 12,000.00',
      'Cairo (Days 1-2): EGP 700.00',
      'Dubai (Day 3): AED 179.00',
      'Transport: EGP 12,000.00',
      'Total: EGP 12,700.00, AED 179.00',
      'Page 1 of 1',
    ]) {
      expect(text).toContain(expected);
    }
  });

  it('reflects later edits, since the PDF is generated on each request', async () => {
    const id = await createItinerary(owner);
    await http()
      .patch(`/api/itineraries/${id}`)
      .set('Cookie', owner)
      .send({ title: 'Renamed trip' });

    const res = await exportPdf(id, owner);

    expect(res.headers['content-disposition']).toBe(
      'inline; filename="renamed-trip.pdf"',
    );
    expect((await pdfText(res.body as Buffer)).text).toContain('Renamed trip');
  });

  it('exports an itinerary with no days yet', async () => {
    const id = await createItinerary(owner);

    const res = await exportPdf(id, owner);

    expect(res.status).toBe(200);
    const { text } = await pdfText(res.body as Buffer);
    expect(text).toContain('Dates: Starts Tue, 1 Dec 2026 (0 days)');
    expect(text).toContain('No days planned yet.');
  });

  it('renders an Arabic itinerary with mixed Arabic and Latin text', async () => {
    // pdf-parse returns the words of a right-to-left line in on-page order, so pure Arabic
    // phrases are expected with their words reversed. The phrases avoid the lam-alef
    // ligature (لا, لأ), whose letters pdf.js extracts in visual order.
    const visual = (phrase: string) => phrase.split(' ').reverse().join(' ');
    const id = await createItinerary(owner, {
      title: 'رحلة القاهرة',
      countryIds: ['EG'],
    });
    const dayId = await addDay(id, 'cairo', 'الوصول مبكرا إلى الفندق');
    const activity = await http()
      .post(`/api/itineraries/${id}/days/${dayId}/activities`)
      .set('Cookie', owner)
      .send({
        title: 'جولة نيلية',
        description: 'عشاء على متن المركب',
        startTime: '19:30',
        cost: { amountMinor: 70000, currency: 'EGP' },
      });
    expect(activity.status).toBe(201);
    await http()
      .post(`/api/itineraries/${id}/days/${dayId}/activities`)
      .set('Cookie', owner)
      .send({ title: 'زيارة Khan el-Khalili', description: 'Inside ticket' })
      .expect(201);

    const res = await exportPdf(id, owner);

    expect(res.status).toBe(200);
    // The file name stays ASCII, so an Arabic title falls back to a generic name.
    expect(res.headers['content-disposition']).toBe(
      'inline; filename="itinerary.pdf"',
    );
    const { text } = await pdfText(res.body as Buffer);
    for (const phrase of [
      'رحلة القاهرة',
      'الوصول مبكرا إلى الفندق',
      'جولة نيلية',
      'عشاء على متن المركب',
    ]) {
      expect(text).toContain(visual(phrase));
    }
    // The activity line reads right to left: time, title, then the cost in brackets.
    expect(text).toContain('(EGP 700.00) نيلية جولة 19:30');
    expect(text).toContain('Khan el-Khalili زيارة');
    expect(text).toContain('Inside ticket');
    expect(text).toContain('Countries: Egypt');
    expect(text).toContain('Day 1 · Tue, 1 Dec 2026 · Cairo');
    expect(text).not.toContain('?');
  });

  it('spreads a 60-day itinerary over several numbered pages', async () => {
    const id = await createItinerary(owner);
    const activity = (n: number) => ({
      _id: new Types.ObjectId(),
      title: `Activity ${n}`,
      description:
        'A long description that wraps over more than one line. '.repeat(4),
      attractionId: null,
      startTime: '10:00',
      cost: null,
      images: [],
    });
    await itineraries().updateOne(
      { _id: new Types.ObjectId(id) },
      {
        $set: {
          days: Array.from({ length: 60 }, (_, i) => ({
            _id: new Types.ObjectId(),
            cityId: i < 30 ? 'cairo' : 'dubai',
            notes: `Notes for day ${i + 1}`,
            activities: Array.from({ length: 5 }, (_, n) => activity(n + 1)),
            budgetEntries: [],
          })),
        },
      },
    );

    const res = await exportPdf(id, owner);

    expect(res.status).toBe(200);
    const { text, pages } = await pdfText(res.body as Buffer);
    expect(pages).toBeGreaterThan(10);
    expect(text).toContain(`Page ${pages} of ${pages}`);
    expect(text).toContain('Day 60 · Fri, 29 Jan 2027 · Dubai');
  });
});
