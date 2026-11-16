// BLG-09: searching published posts with GET /api/posts?q= (keyword in the title, a tag or the
// author name; ordered by likes + comments, newest first on a tie). The database is touched only
// to arrange fixtures.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const at = (day: number) => new Date(Date.UTC(2026, 9, day));

describe('GET /api/posts?q= search (e2e, BLG-09)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let jane: Types.ObjectId;
  let omar: Types.ObjectId;
  let gone: Types.ObjectId;

  const http = () => request(testApp.app.getHttpServer());
  const search = (query: Record<string, string | number>) =>
    http().get('/api/posts').query(query);
  const titles = (res: request.Response) =>
    (res.body.items as { title: string }[]).map((i) => i.title);

  const insertPost = (fields: Record<string, unknown>) =>
    connection.collection('blog_posts').insertOne({
      authorUserId: jane,
      slug: `slug-${new Types.ObjectId().toHexString()}`,
      body: 'A plain body.',
      status: 'PUBLISHED',
      publishedAt: at(1),
      tags: [],
      images: [],
      likeCount: 0,
      commentCount: 0,
      moderation: {
        isHidden: false,
        hiddenAt: null,
        hiddenBy: null,
        reason: null,
      },
      createdAt: at(1),
      updatedAt: at(1),
      ...fields,
    });

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    jane = await insertUser(connection, {
      email: 'jane@example.com',
      password: 'secret123',
      name: 'Jane Doe',
    });
    omar = await insertUser(connection, {
      email: 'omar@example.com',
      password: 'secret123',
      name: 'Omar Nilesson',
    });
    gone = await insertUser(connection, {
      email: 'gone@example.com',
      password: 'secret123',
      name: 'Nile Ghost',
      status: 'DEACTIVATED',
    });

    // Matching "nile": by title, by tag, by author name (Omar Nilesson), in different orders
    // of interaction score.
    await insertPost({
      title: 'Sunset on the Nile',
      publishedAt: at(1),
      likeCount: 2,
      commentCount: 1, // score 3
    });
    await insertPost({
      title: 'Felucca day',
      tags: ['nile-cruise'],
      publishedAt: at(2),
      likeCount: 10,
      commentCount: 5, // score 15: first
    });
    await insertPost({
      title: 'Street food',
      authorUserId: omar,
      publishedAt: at(3),
      likeCount: 1,
      commentCount: 2, // score 3, newer than "Sunset on the Nile"
    });
    await insertPost({
      title: 'Quiet morning',
      publishedAt: at(4), // score 0
      tags: ['NILE'.toLowerCase()],
    });

    // Not matching: the keyword only in the body.
    await insertPost({
      title: 'Pyramids',
      body: 'We sailed on the Nile all day.',
      publishedAt: at(5),
      likeCount: 50,
    });
    // Matching, but never visible.
    await insertPost({
      title: 'Nile draft',
      status: 'DRAFT',
      publishedAt: null,
    });
    await insertPost({
      title: 'Nile hidden',
      publishedAt: at(6),
      moderation: {
        isHidden: true,
        hiddenAt: at(6),
        hiddenBy: jane,
        reason: 'spam',
      },
    });
    await insertPost({
      title: 'Nile by a deactivated author',
      authorUserId: gone,
      publishedAt: at(7),
    });
    // Literal-match fixtures.
    await insertPost({ title: 'Regex (a+)+$ in a title', publishedAt: at(8) });
    // A long body for the excerpt.
    await insertPost({
      title: 'Long Nile story',
      body: `${'Lorem ipsum dolor sit amet. '.repeat(20)}\n\nThe end.`,
      publishedAt: at(9),
      commentCount: 1, // score 1
    });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('lets a guest search by title, tag or author name, case-insensitively, ordered by likes + comments then newest', async () => {
    const res = await search({ q: 'NiLe' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, limit: 10, total: 5 });
    expect(titles(res)).toEqual([
      'Felucca day', // 15
      'Street food', // 3, newer
      'Sunset on the Nile', // 3, older
      'Long Nile story', // 1
      'Quiet morning', // 0
    ]);
  });

  it('never matches the body alone, and leaves out drafts, hidden posts and deactivated authors (page and total)', async () => {
    const res = await search({ q: 'nile', limit: 100 });

    expect(titles(res)).not.toContain('Pyramids');
    expect(titles(res)).not.toContain('Nile draft');
    expect(titles(res)).not.toContain('Nile hidden');
    expect(titles(res)).not.toContain('Nile by a deactivated author');
    expect(res.body.total).toBe(5);
    // A deactivated author's name is not searchable either.
    expect((await search({ q: 'ghost' })).body).toMatchObject({
      items: [],
      total: 0,
    });
  });

  it('shows title, author, date and an excerpt of the body for each result', async () => {
    const res = await search({ q: 'nilesson' });

    expect(res.body.items).toEqual([
      {
        id: expect.any(String),
        slug: expect.any(String),
        title: 'Street food',
        author: { id: omar.toHexString(), name: 'Omar Nilesson' },
        publishedAt: at(3).toISOString(),
        tags: [],
        thumbnail: null,
        likeCount: 1,
        commentCount: 2,
        excerpt: 'A plain body.',
      },
    ]);
  });

  it('cuts a long body into a short excerpt at a word, with whitespace collapsed', async () => {
    const res = await search({ q: 'long nile' });
    const excerpt = res.body.items[0].excerpt as string;

    expect(excerpt.length).toBeLessThanOrEqual(201); // plain ASCII here
    expect(excerpt.startsWith('Lorem ipsum dolor sit amet. Lorem')).toBe(true);
    expect(excerpt.endsWith('…')).toBe(true);
    expect(excerpt).not.toMatch(/\s{2,}|\n/);
    expect(excerpt).not.toContain('The end.');
  });

  it('answers "no results" with an empty page', async () => {
    const res = await search({ q: 'zanzibar' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [], page: 1, limit: 10, total: 0 });
  });

  it('matches the keyword literally, never as a pattern', async () => {
    expect(titles(await search({ q: '(a+)+$' }))).toEqual([
      'Regex (a+)+$ in a title',
    ]);
    expect((await search({ q: '.*' })).body.total).toBe(0);
  });

  it('paginates the results in the same order', async () => {
    const first = await search({ q: 'nile', page: 1, limit: 2 });
    const second = await search({ q: 'nile', page: 2, limit: 2 });

    expect(first.body).toMatchObject({ page: 1, limit: 2, total: 5 });
    expect(titles(first)).toEqual(['Felucca day', 'Street food']);
    expect(titles(second)).toEqual(['Sunset on the Nile', 'Long Nile story']);
  });

  it('combined with a tag, both must match', async () => {
    const res = await search({ q: 'nile', tag: 'nile-cruise' });

    expect(titles(res)).toEqual(['Felucca day']);
  });

  it('a blank keyword is the normal list, newest first (BLG-02)', async () => {
    const res = await search({ q: '   ', limit: 3 });

    expect(res.status).toBe(200);
    expect(titles(res)).toEqual([
      'Long Nile story',
      'Regex (a+)+$ in a title',
      'Pyramids',
    ]);
  });

  it('rejects a keyword over 100 characters or a repeated q (400)', async () => {
    const tooLong = await search({ q: 'x'.repeat(101) });
    const repeated = await http().get('/api/posts?q=a&q=b');

    expect(tooLong.status).toBe(400);
    expect(tooLong.body.code).toBe('VALIDATION_FAILED');
    expect(repeated.status).toBe(400);
    expect((await search({ q: 'x'.repeat(100) })).status).toBe(200);
  });
});
