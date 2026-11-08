import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import request from 'supertest';

import { createTestApp, TestApp } from './utils/test-app';

// GEN-08: uploaded images are served by URL at /uploads/<storageKey>.
describe('GET /uploads/:storageKey (GEN-08)', () => {
  let rootDir: string;
  let testApp: TestApp;
  let previousUploadDir: string | undefined;
  const storageKey = `${randomUUID()}.png`;
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  beforeAll(async () => {
    rootDir = await mkdtemp(join(tmpdir(), 'doomigo-uploads-e2e-'));
    const uploadDir = join(rootDir, 'uploads');
    await mkdir(uploadDir);
    await writeFile(join(uploadDir, storageKey), png);
    await writeFile(join(uploadDir, '.secret'), 'dotfile secret');
    await writeFile(join(rootDir, 'outside.txt'), 'outside secret');

    previousUploadDir = process.env.UPLOAD_DIR;
    process.env.UPLOAD_DIR = uploadDir;
    testApp = await createTestApp();
  });

  afterAll(async () => {
    await testApp?.close();
    if (previousUploadDir === undefined) {
      delete process.env.UPLOAD_DIR;
    } else {
      process.env.UPLOAD_DIR = previousUploadDir;
    }
    await rm(rootDir, { recursive: true, force: true });
  });

  const get = (path: string) => request(testApp.app.getHttpServer()).get(path);

  it('serves a stored image with nosniff', async () => {
    const res = await get(`/uploads/${storageKey}`)
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (chunk: Buffer) => chunks.push(chunk));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.body).toEqual(png);
  });

  it('does not serve dotfiles', async () => {
    const res = await get('/uploads/.secret');

    expect(res.status).toBe(404);
    expect(res.text).not.toContain('dotfile secret');
  });

  it.each(['/uploads/../outside.txt', '/uploads/%2e%2e/outside.txt'])(
    'does not serve files outside the upload folder (%s)',
    async (path) => {
      const res = await get(path);

      expect(res.status).toBe(404);
      expect(res.text).not.toContain('outside secret');
    },
  );

  it('does not list the folder', async () => {
    const res = await get('/uploads/');

    expect(res.status).toBe(404);
    expect(res.text).not.toContain(storageKey);
  });
});
