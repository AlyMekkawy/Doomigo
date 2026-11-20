// Black-box tests for linking an itinerary to a post (bonus BLG-13) through the BLG-04 edit
// endpoint PATCH /api/posts/:id, and for what GET /api/posts/:id then shows.
// Posts and itineraries are created through the API. The database is touched only to arrange
// what has no endpoint yet: an itinerary's visibility (ITN-20) and account status (ACC-12/16),
// and to confirm the stored link.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';

describe('Linking an itinerary to a post (e2e, BLG-13)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let janeCookie: string;
  let samCookie: string;
  let sam: Types.ObjectId;

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const createPost = async (status: 'PUBLISHED' | 'DRAFT' = 'PUBLISHED') => {
    const res = await http()
      .post('/api/posts')
      .set('Cookie', janeCookie)
      .send({ title: 'Nile notes', body: 'Body', status });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  // ITN-20 has no endpoint yet, so visibility is arranged directly.
  const setVisibility = (id: string, visibility: 'PUBLIC' | 'PRIVATE') =>
    connection
      .collection('itineraries')
      .updateOne({ _id: new Types.ObjectId(id) }, { $set: { visibility } });
  const createItinerary = async (
    cookie: string,
    visibility: 'PUBLIC' | 'PRIVATE',
  ) => {
    const res = await http()
      .post('/api/itineraries')
      .set('Cookie', cookie)
      .send({ title: 'Nile trip', countryIds: ['EG'], startDate: '2026-12-01' });
    expect(res.status).toBe(201);
    const id = res.body.id as string;
    await setVisibility(id, visibility);
    return id;
  };
  const setStatus = (userId: Types.ObjectId, status: string) =>
    connection
      .collection('users')
      .updateOne({ _id: userId }, { $set: { status } });
  const patch = (
    id: string,
    body: unknown,
    cookie: string | null = janeCookie,
  ) => {
    const req = http().patch(`/api/posts/${id}`);
    return (cookie ? req.set('Cookie', cookie) : req).send(body as object);
  };
  const publicItinerary = async (postId: string) => {
    const res = await http().get(`/api/posts/${postId}`);
    expect(res.status).toBe(200);
    return res.body.itinerary as { id: string; title: string } | null;
  };
  const storedLink = async (postId: string) =>
    ((
      await connection
        .collection('blog_posts')
        .findOne({ _id: new Types.ObjectId(postId) })
    )?.itineraryId as Types.ObjectId | null | undefined) ?? null;
  const expectItineraryNotFound = (res: request.Response) => {
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({
      code: 'NOT_FOUND',
      message: 'Itinerary not found',
    });
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    await connection
      .collection<{ _id: string; name: string; currency: string }>('countries')
      .insertOne({ _id: 'EG', name: 'Egypt', currency: 'EGP' });
    await insertUser(connection, {
      email: 'jane@example.com',
      password: PASSWORD,
      name: 'Jane Doe',
    });
    sam = await insertUser(connection, {
      email: 'sam@example.com',
      password: PASSWORD,
      name: 'Sam Roe',
    });
    janeCookie = await login('jane@example.com');
    samCookie = await login('sam@example.com');
  });

  // Itineraries are created with Sam's session, so he is active again before every test.
  beforeEach(async () => {
    await setStatus(sam, 'ACTIVE');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it("links the author's own private itinerary; readers see null until it is public", async () => {
    const postId = await createPost();
    const itineraryId = await createItinerary(janeCookie, 'PRIVATE');

    const res = await patch(postId, { itineraryId });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: postId, itineraryId });
    expect((await storedLink(postId))?.toString()).toBe(itineraryId);
    expect(await publicItinerary(postId)).toBeNull();

    await setVisibility(itineraryId, 'PUBLIC');
    expect(await publicItinerary(postId)).toEqual({
      id: itineraryId,
      title: 'Nile trip',
    });
  });

  it('links an itinerary to a draft too', async () => {
    const postId = await createPost('DRAFT');
    const itineraryId = await createItinerary(janeCookie, 'PRIVATE');

    const res = await patch(postId, { itineraryId });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'DRAFT', itineraryId });
  });

  it("links someone else's public itinerary and shows it on the post page", async () => {
    const postId = await createPost();
    const itineraryId = await createItinerary(samCookie, 'PUBLIC');

    const res = await patch(postId, { itineraryId });

    expect(res.status).toBe(200);
    expect(res.body.itineraryId).toBe(itineraryId);
    expect(await publicItinerary(postId)).toEqual({
      id: itineraryId,
      title: 'Nile trip',
    });
  });

  it('hides it from the post page as soon as it is made private (ITN-20)', async () => {
    const postId = await createPost();
    const itineraryId = await createItinerary(samCookie, 'PUBLIC');
    expect((await patch(postId, { itineraryId })).status).toBe(200);

    await setVisibility(itineraryId, 'PRIVATE');

    expect(await publicItinerary(postId)).toBeNull();
    // The stored link is kept, so it comes back if the itinerary is made public again.
    expect((await storedLink(postId))?.toString()).toBe(itineraryId);
    await setVisibility(itineraryId, 'PUBLIC');
    expect(await publicItinerary(postId)).not.toBeNull();
  });

  it("hides it from the post page when the itinerary's owner is deactivated (ACC-12)", async () => {
    const postId = await createPost();
    const itineraryId = await createItinerary(samCookie, 'PUBLIC');
    expect((await patch(postId, { itineraryId })).status).toBe(200);

    await setStatus(sam, 'DEACTIVATED');

    expect(await publicItinerary(postId)).toBeNull();
  });

  it("keeps it visible when the itinerary's owner is only suspended (ACC-16)", async () => {
    const postId = await createPost();
    const itineraryId = await createItinerary(samCookie, 'PUBLIC');
    expect((await patch(postId, { itineraryId })).status).toBe(200);

    await setStatus(sam, 'SUSPENDED');

    expect(await publicItinerary(postId)).toEqual({
      id: itineraryId,
      title: 'Nile trip',
    });
  });

  it("refuses someone else's private itinerary with the same 404 as a missing one (ACC-11)", async () => {
    const postId = await createPost();
    const privateId = await createItinerary(samCookie, 'PRIVATE');

    expectItineraryNotFound(await patch(postId, { itineraryId: privateId }));
    expectItineraryNotFound(
      await patch(postId, { itineraryId: new Types.ObjectId().toString() }),
    );
    expect(await storedLink(postId)).toBeNull();
  });

  it('refuses a public itinerary whose owner is deactivated (ACC-12)', async () => {
    const postId = await createPost();
    const itineraryId = await createItinerary(samCookie, 'PUBLIC');
    await setStatus(sam, 'DEACTIVATED');

    expectItineraryNotFound(await patch(postId, { itineraryId }));
    expect(await storedLink(postId)).toBeNull();
  });

  it('unlinks with null, and leaves the link alone when itineraryId is not sent', async () => {
    const postId = await createPost();
    const itineraryId = await createItinerary(janeCookie, 'PUBLIC');
    expect((await patch(postId, { itineraryId })).status).toBe(200);

    const retitled = await patch(postId, { title: 'New title' });
    expect(retitled.status).toBe(200);
    expect(retitled.body.itineraryId).toBe(itineraryId);

    const unlinked = await patch(postId, { itineraryId: null });
    expect(unlinked.status).toBe(200);
    expect(unlinked.body.itineraryId).toBeNull();
    expect(await storedLink(postId)).toBeNull();
    expect(await publicItinerary(postId)).toBeNull();
  });

  it('returns 403 to a non-author, as for any other edit (BLG-04), and changes nothing', async () => {
    const postId = await createPost();
    const itineraryId = await createItinerary(samCookie, 'PUBLIC');

    const res = await patch(postId, { itineraryId }, samCookie);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FORBIDDEN');
    expect(await storedLink(postId)).toBeNull();
  });

  it('returns 404 for an unknown or malformed post id', async () => {
    expect(
      (await patch(new Types.ObjectId().toString(), { itineraryId: null }))
        .status,
    ).toBe(404);
    expect((await patch('nope', { itineraryId: null })).status).toBe(404);
  });

  it('returns 401 without a session and 400 for an itineraryId that is not an id', async () => {
    const postId = await createPost();

    expect((await patch(postId, { itineraryId: null }, null)).status).toBe(401);

    for (const itineraryId of ['nope', 5]) {
      const bad = await patch(postId, { itineraryId });
      expect(bad.status).toBe(400);
      expect(bad.body.code).toBe('VALIDATION_FAILED');
      expect(bad.body.details.itineraryId.length).toBeGreaterThan(0);
    }
  });

  it('shows itinerary null on a post that never had one', async () => {
    expect(await publicItinerary(await createPost())).toBeNull();
  });

  // Project Description §8.9: PATCH /api/posts/:id/itinerary, the same update as itineraryId on
  // PATCH /api/posts/:id.
  describe('PATCH /api/posts/:id/itinerary', () => {
    const link = (
      id: string,
      body: unknown,
      cookie: string | null = janeCookie,
    ) => {
      const req = http().patch(`/api/posts/${id}/itinerary`);
      return (cookie ? req.set('Cookie', cookie) : req).send(body as object);
    };

    it("links the author's own and someone else's public itinerary, and unlinks with null", async () => {
      const postId = await createPost();
      const own = await createItinerary(janeCookie, 'PRIVATE');
      const theirs = await createItinerary(samCookie, 'PUBLIC');

      const linked = await link(postId, { itineraryId: own });
      expect(linked.status).toBe(200);
      expect(linked.body).toMatchObject({ id: postId, itineraryId: own });
      expect((await storedLink(postId))?.toString()).toBe(own);

      expect((await link(postId, { itineraryId: theirs })).status).toBe(200);
      expect(await publicItinerary(postId)).toMatchObject({ id: theirs });

      const unlinked = await link(postId, { itineraryId: null });
      expect(unlinked.status).toBe(200);
      expect(unlinked.body.itineraryId).toBeNull();
      expect(await storedLink(postId)).toBeNull();
    });

    it("refuses someone else's private or a missing itinerary (404) and another author's post (403)", async () => {
      const postId = await createPost();
      const samsPrivate = await createItinerary(samCookie, 'PRIVATE');

      expectItineraryNotFound(await link(postId, { itineraryId: samsPrivate }));
      expectItineraryNotFound(
        await link(postId, { itineraryId: new Types.ObjectId().toString() }),
      );
      const own = await createItinerary(janeCookie, 'PRIVATE');
      expect((await link(postId, { itineraryId: own }, samCookie)).status).toBe(
        403,
      );
      expect(await storedLink(postId)).toBeNull();
    });

    it('validates the body (400) and needs a session (401)', async () => {
      const postId = await createPost();

      for (const body of [{}, { itineraryId: 'nope' }, { itineraryId: null, title: 'x' }]) {
        const res = await link(postId, body);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
      expect((await link(postId, { itineraryId: null }, null)).status).toBe(401);
      expect(
        (await link(new Types.ObjectId().toString(), { itineraryId: null })).status,
      ).toBe(404);
    });
  });
});
