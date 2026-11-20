// Black-box tests for POST /api/posts/:id/images and DELETE /api/posts/:id/images/:imageId
// (BLG-10: attach images to your own post and remove them, under GEN-08). Posts are created
// through POST /api/posts (BLG-01); the database is read only to check what was stored.
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { MAX_IMAGE_BYTES } from '../src/config/business.constants';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_HEADER = [0xff, 0xd8, 0xff, 0xe0];

const withHeader = (header: number[], size: number) => {
  const buffer = Buffer.alloc(size);
  Buffer.from(header).copy(buffer);
  return buffer;
};
const png = (size = 100) => withHeader(PNG_HEADER, size);
const jpeg = (size = 100) => withHeader(JPEG_HEADER, size);

interface ImageView {
  id: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
}

describe('POST / DELETE /api/posts/:id/images (e2e, BLG-10)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let uploadDir: string;
  let janeCookie: string;
  let otherCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const createPost = async (
    body: Record<string, unknown> = {},
    cookie = janeCookie,
  ) => {
    const res = await http()
      .post('/api/posts')
      .set('Cookie', cookie)
      .send({ title: 'Nile notes', body: 'A day on the river', ...body });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  const upload = (
    postId: string,
    file: Buffer | null = png(),
    cookie = janeCookie,
    name = 'photo.png',
  ) => {
    let req = http().post(`/api/posts/${postId}/images`);
    if (cookie) req = req.set('Cookie', cookie);
    return file ? req.attach('file', file, name) : req.field('note', 'x');
  };
  const removeImage = (
    postId: string,
    imageId: string,
    cookie = janeCookie,
  ) => {
    const req = http().delete(`/api/posts/${postId}/images/${imageId}`);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const storedImages = async (postId: string) =>
    ((
      await connection
        .collection('blog_posts')
        .findOne({ _id: new Types.ObjectId(postId) })
    )?.images ?? []) as {
      _id: Types.ObjectId;
      storageKey: string;
    }[];
  const filesOnDisk = () => readdir(uploadDir);
  const fileOf = (url: string) => join(uploadDir, url.split('/').pop()!);

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'doomigo-blg10-'));
    process.env.UPLOAD_DIR = uploadDir;
    testApp = await createTestApp();
    connection = testApp.connection;
    await insertUser(connection, {
      email: 'jane@example.com',
      password: PASSWORD,
      name: 'Jane Doe',
    });
    await insertUser(connection, {
      email: 'other@example.com',
      password: PASSWORD,
      name: 'Other',
    });
    janeCookie = await login('jane@example.com');
    otherCookie = await login('other@example.com');
  });

  beforeEach(async () => {
    await connection.collection('blog_posts').deleteMany({});
    for (const file of await filesOnDisk()) await rm(join(uploadDir, file));
  });

  afterAll(async () => {
    await testApp?.close();
    delete process.env.UPLOAD_DIR;
    await rm(uploadDir, { recursive: true, force: true });
  });

  describe('POST /api/posts/:id/images', () => {
    it('attaches a PNG to a draft: 201 with the post, the file stored and served', async () => {
      const postId = await createPost();

      const res = await upload(postId);

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ id: postId, status: 'DRAFT' });
      expect(res.body.images).toHaveLength(1);
      const [image] = res.body.images as ImageView[];
      expect(image).toEqual({
        id: expect.stringMatching(/^[0-9a-f]{24}$/),
        url: expect.stringMatching(/^\/uploads\/[0-9a-f-]{36}\.png$/),
        mimeType: 'image/png',
        sizeBytes: 100,
        uploadedAt: expect.any(String),
      });
      expect(image).not.toHaveProperty('storageKey');
      expect(existsSync(fileOf(image.url))).toBe(true);
      await http().get(image.url).expect(200);
    });

    it('attaches a JPG to a published post, shown to the author and on the public page', async () => {
      const postId = await createPost({ status: 'PUBLISHED' });

      const res = await upload(postId, jpeg(), janeCookie, 'photo.jpg');
      expect(res.status).toBe(201);
      const [image] = res.body.images as ImageView[];
      expect(image.mimeType).toBe('image/jpeg');

      const mine = await http()
        .get(`/api/posts/mine/${postId}`)
        .set('Cookie', janeCookie);
      expect(mine.body.images).toEqual([image]);

      const publicPage = await http().get(`/api/posts/${postId}`);
      expect(publicPage.body.images).toEqual([{ url: image.url }]);
    });

    it('requires a session (401) and stores nothing', async () => {
      const postId = await createPost();

      const res = await upload(postId, png(), '');

      expect(res.status).toBe(401);
      expect(await filesOnDisk()).toEqual([]);
    });

    it("refuses someone else's post with BLG-04's 403 and stores nothing", async () => {
      const postId = await createPost();
      const edit = await http()
        .patch(`/api/posts/${postId}`)
        .set('Cookie', otherCookie)
        .send({ title: 'X' });

      const res = await upload(postId, png(), otherCookie);

      expect(res.status).toBe(403);
      expect(res.body).toEqual(edit.body);
      expect(res.body).toEqual({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'You can only change your own posts',
      });
      expect(await filesOnDisk()).toEqual([]);
      expect(await storedImages(postId)).toEqual([]);
    });

    it('returns 404 for an unknown or malformed post id', async () => {
      for (const id of [new Types.ObjectId().toString(), 'not-an-id']) {
        const res = await upload(id);
        expect(res.status).toBe(404);
        expect(res.body.code).toBe('NOT_FOUND');
      }
      expect(await filesOnDisk()).toEqual([]);
    });

    it('rejects a missing file, a non-image and a renamed text file with 400', async () => {
      const postId = await createPost();

      const missing = await upload(postId, null);
      const text = await upload(
        postId,
        Buffer.from('hello'),
        janeCookie,
        'a.txt',
      );
      const fake = await upload(
        postId,
        Buffer.from('not a png'),
        janeCookie,
        'a.png',
      );

      for (const res of [missing, text, fake]) {
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
        expect(res.body.details.file).toBeDefined();
      }
      expect(await filesOnDisk()).toEqual([]);
    });

    it('rejects a file over 5 MB with 413 FILE_TOO_LARGE', async () => {
      const postId = await createPost();

      const res = await upload(postId, png(MAX_IMAGE_BYTES + 1));

      expect(res.status).toBe(413);
      expect(res.body.code).toBe('FILE_TOO_LARGE');
      expect(await filesOnDisk()).toEqual([]);
    });

    it('rejects a sixth image with 400 IMAGE_LIMIT_REACHED', async () => {
      const postId = await createPost();
      for (let index = 0; index < 5; index += 1) {
        expect((await upload(postId)).status).toBe(201);
      }

      const res = await upload(postId);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('IMAGE_LIMIT_REACHED');
      expect(await storedImages(postId)).toHaveLength(5);
      expect(await filesOnDisk()).toHaveLength(5);
    });

    it('never goes past 5 images when uploads arrive at the same time, and leaves no orphan files', async () => {
      const postId = await createPost();
      for (let index = 0; index < 4; index += 1) {
        expect((await upload(postId)).status).toBe(201);
      }

      const results = await Promise.all([
        upload(postId),
        upload(postId),
        upload(postId),
      ]);

      const statuses = results.map((res) => res.status).sort();
      expect(statuses).toEqual([201, 400, 400]);
      for (const res of results.filter((each) => each.status === 400)) {
        expect(res.body.code).toBe('IMAGE_LIMIT_REACHED');
      }
      const images = await storedImages(postId);
      expect(images).toHaveLength(5);
      expect((await filesOnDisk()).sort()).toEqual(
        images.map((image) => image.storageKey).sort(),
      );
    });
  });

  describe('DELETE /api/posts/:id/images/:imageId', () => {
    const postWithImages = async (count: number) => {
      const postId = await createPost();
      let images: ImageView[] = [];
      for (let index = 0; index < count; index += 1) {
        images = (await upload(postId)).body.images as ImageView[];
      }
      return { postId, images };
    };

    it('removes the image from the post and deletes its file', async () => {
      const { postId, images } = await postWithImages(2);

      const res = await removeImage(postId, images[0].id);

      expect(res.status).toBe(200);
      expect(res.body.images).toEqual([images[1]]);
      expect(existsSync(fileOf(images[0].url))).toBe(false);
      expect(existsSync(fileOf(images[1].url))).toBe(true);
      await http().get(images[0].url).expect(404);
    });

    it('returns 404 when the image was already removed', async () => {
      const { postId, images } = await postWithImages(1);
      expect((await removeImage(postId, images[0].id)).status).toBe(200);

      const again = await removeImage(postId, images[0].id);

      expect(again.status).toBe(404);
      expect(again.body.code).toBe('NOT_FOUND');
    });

    it('returns 404 for an image of another post, and leaves that image alone', async () => {
      const first = await postWithImages(1);
      const second = await postWithImages(1);

      const res = await removeImage(first.postId, second.images[0].id);

      expect(res.status).toBe(404);
      expect(await storedImages(second.postId)).toHaveLength(1);
      expect(existsSync(fileOf(second.images[0].url))).toBe(true);
    });

    it('returns 404 for an unknown or malformed image id, or post id', async () => {
      const { postId, images } = await postWithImages(1);

      for (const [post, image] of [
        [postId, new Types.ObjectId().toString()],
        [postId, 'not-an-id'],
        [new Types.ObjectId().toString(), images[0].id],
        ['not-an-id', images[0].id],
      ]) {
        expect((await removeImage(post, image)).status).toBe(404);
      }
      expect(await storedImages(postId)).toHaveLength(1);
    });

    it("refuses someone else's post with 403 and a guest with 401; nothing is removed", async () => {
      const { postId, images } = await postWithImages(1);

      const forbidden = await removeImage(postId, images[0].id, otherCookie);
      const guest = await removeImage(postId, images[0].id, '');

      expect(forbidden.status).toBe(403);
      expect(forbidden.body.code).toBe('FORBIDDEN');
      expect(guest.status).toBe(401);
      expect(await storedImages(postId)).toHaveLength(1);
      expect(existsSync(fileOf(images[0].url))).toBe(true);
    });

    it('lets only one of two deletes at the same time succeed', async () => {
      const { postId, images } = await postWithImages(1);

      const results = await Promise.all([
        removeImage(postId, images[0].id),
        removeImage(postId, images[0].id),
      ]);

      expect(results.map((res) => res.status).sort()).toEqual([200, 404]);
      expect(await storedImages(postId)).toEqual([]);
      expect(await filesOnDisk()).toEqual([]);
    });

    it('frees a slot: after removing one of 5, another can be attached', async () => {
      const { postId, images } = await postWithImages(5);

      expect((await removeImage(postId, images[0].id)).status).toBe(200);

      expect((await upload(postId)).status).toBe(201);
      expect(await storedImages(postId)).toHaveLength(5);
    });
  });
});
