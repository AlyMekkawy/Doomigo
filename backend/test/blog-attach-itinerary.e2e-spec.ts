// Black-box tests for PATCH /api/posts/:id/itinerary (BLG-13).
// The database is touched only to arrange fixtures and to confirm the stored link.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const at = (day: number) => new Date(Date.UTC(2026, 9, day));

describe('PATCH /api/posts/:id/itinerary (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let jane: { id: Types.ObjectId; cookie: string };
  let sam: { id: Types.ObjectId; cookie: string };

  const http = () => request(testApp.app.getHttpServer());
  const patch = (id: string | Types.ObjectId, body: unknown, cookie?: string) => {
    const req = http().patch(`/api/posts/${id.toString()}/itinerary`).send(body as object);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const insertAndLogin = async (email: string) => {
    const id = await insertUser(connection, { email, password: PASSWORD });
    const res = await http().post('/api/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return { id, cookie: cookieHeader(res) };
  };
  const insertPost = async (authorUserId: Types.ObjectId, status = 'PUBLISHED') => {
    const _id = new Types.ObjectId();
    await connection.collection('blog_posts').insertOne({
      _id,
      authorUserId,
      title: 'A post',
      slug: `slug-${_id.toHexString()}`,
      body: 'body',
      status,
      publishedAt: status === 'PUBLISHED' ? at(1) : null,
      tags: [],
      images: [],
      likeCount: 0,
      commentCount: 0,
      itineraryId: null,
      moderation: { isHidden: false, hiddenAt: null, hiddenBy: null, reason: null },
      createdAt: at(1),
      updatedAt: at(1),
    });
    return _id;
  };
  const insertItinerary = async (ownerUserId: Types.ObjectId, visibility: string) => {
    const _id = new Types.ObjectId();
    await connection.collection('itineraries').insertOne({
      _id,
      ownerUserId,
      title: 'Trip',
      visibility,
      days: [],
      createdAt: at(1),
      updatedAt: at(1),
    });
    return _id;
  };
  const storedItinerary = async (postId: Types.ObjectId) => {
    const doc = await connection.collection('blog_posts').findOne({ _id: postId });
    return doc?.itineraryId ?? null;
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    jane = await insertAndLogin('jane@example.com');
    sam = await insertAndLogin('sam@example.com');
  });

  afterAll(async () => {
    await testApp.close();
  });

  it('401s without a session', async () => {
    const postId = await insertPost(jane.id);
    const res = await patch(postId, { itineraryId: null });
    expect(res.status).toBe(401);
  });

  it('400s when itineraryId is missing or not an id', async () => {
    const postId = await insertPost(jane.id);
    for (const body of [{}, { itineraryId: 'nope' }, { itineraryId: 5 }]) {
      const res = await patch(postId, body, jane.cookie);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    }
  });

  it('404s on a malformed or unknown post id', async () => {
    expect((await patch('nope', { itineraryId: null }, jane.cookie)).status).toBe(404);
    expect(
      (await patch(new Types.ObjectId(), { itineraryId: null }, jane.cookie)).status,
    ).toBe(404);
  });

  it('404s when the post belongs to someone else', async () => {
    const postId = await insertPost(sam.id);
    const itineraryId = await insertItinerary(jane.id, 'PUBLIC');

    const res = await patch(postId, { itineraryId: itineraryId.toString() }, jane.cookie);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
    expect(await storedItinerary(postId)).toBeNull();
  });

  it('404s for a private itinerary owned by someone else', async () => {
    const postId = await insertPost(jane.id);
    const itineraryId = await insertItinerary(sam.id, 'PRIVATE');

    const res = await patch(postId, { itineraryId: itineraryId.toString() }, jane.cookie);

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Itinerary not found');
    expect(await storedItinerary(postId)).toBeNull();
  });

  it('404s for an unknown itinerary', async () => {
    const postId = await insertPost(jane.id);
    const res = await patch(
      postId,
      { itineraryId: new Types.ObjectId().toString() },
      jane.cookie,
    );
    expect(res.status).toBe(404);
  });

  it("attaches someone else's public itinerary", async () => {
    const postId = await insertPost(jane.id);
    const itineraryId = await insertItinerary(sam.id, 'PUBLIC');

    const res = await patch(postId, { itineraryId: itineraryId.toString() }, jane.cookie);

    expect(res.status).toBe(200);
    expect(res.body.itineraryId).toBe(itineraryId.toString());
    expect((await storedItinerary(postId))?.toString()).toBe(itineraryId.toString());
  });

  it('attaches her own private itinerary to a draft', async () => {
    const postId = await insertPost(jane.id, 'DRAFT');
    const itineraryId = await insertItinerary(jane.id, 'PRIVATE');

    const res = await patch(postId, { itineraryId: itineraryId.toString() }, jane.cookie);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('DRAFT');
    expect((await storedItinerary(postId))?.toString()).toBe(itineraryId.toString());
  });

  it('detaches with null', async () => {
    const postId = await insertPost(jane.id);
    const itineraryId = await insertItinerary(jane.id, 'PUBLIC');
    await patch(postId, { itineraryId: itineraryId.toString() }, jane.cookie);

    const res = await patch(postId, { itineraryId: null }, jane.cookie);

    expect(res.status).toBe(200);
    expect(res.body.itineraryId).toBeNull();
    expect(await storedItinerary(postId)).toBeNull();
  });
});
