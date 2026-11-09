import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ConfigService } from '@nestjs/config';

import { ImageMimeType } from '../schemas/image.schema';
import { StorageService } from './storage.service';

const UUID =
  '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';

describe('StorageService (GEN-08)', () => {
  let rootDir: string;
  let uploadDir: string;
  let storage: StorageService;

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), 'doomigo-storage-'));
    // A subfolder that does not exist yet, so save() must create it.
    uploadDir = join(rootDir, 'uploads');
    storage = new StorageService(new ConfigService({ UPLOAD_DIR: uploadDir }));
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
  });

  it('saves a PNG with a .png key and returns its URL', async () => {
    const buffer = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

    const { url, storageKey } = await storage.save(buffer, ImageMimeType.PNG);

    expect(storageKey).toMatch(new RegExp(`^${UUID}\\.png$`));
    expect(url).toBe(`/uploads/${storageKey}`);
    expect(await readFile(join(uploadDir, storageKey))).toEqual(buffer);
  });

  it('saves a JPEG with a .jpg key', async () => {
    const { storageKey } = await storage.save(
      Buffer.from([0xff, 0xd8, 0xff]),
      ImageMimeType.JPEG,
    );

    expect(storageKey).toMatch(new RegExp(`^${UUID}\\.jpg$`));
  });

  it('gives every saved file a different key', async () => {
    const buffer = Buffer.from([0xff, 0xd8, 0xff]);
    const first = await storage.save(buffer, ImageMimeType.JPEG);
    const second = await storage.save(buffer, ImageMimeType.JPEG);

    expect(first.storageKey).not.toBe(second.storageKey);
  });

  it('deletes a saved file', async () => {
    const { storageKey } = await storage.save(
      Buffer.from([0xff, 0xd8, 0xff]),
      ImageMimeType.JPEG,
    );

    await storage.delete(storageKey);

    expect(existsSync(join(uploadDir, storageKey))).toBe(false);
  });

  it('does not throw when the file is already gone', async () => {
    const { storageKey } = await storage.save(
      Buffer.from([0xff, 0xd8, 0xff]),
      ImageMimeType.JPEG,
    );
    await storage.delete(storageKey);

    await expect(storage.delete(storageKey)).resolves.toBeUndefined();
  });

  it('does not delete files outside the upload directory', async () => {
    await storage.save(Buffer.from([0xff, 0xd8, 0xff]), ImageMimeType.JPEG);
    const outside = join(rootDir, 'evil.png');
    await writeFile(outside, 'keep me');

    await expect(storage.delete('../evil.png')).rejects.toThrow(
      'Invalid storage key',
    );
    expect(existsSync(outside)).toBe(true);
  });

  it.each([
    '',
    'evil.png',
    '/etc/passwd',
    '..\\evil.png',
    '123e4567-e89b-42d3-a456-426614174000.gif',
    '123e4567-e89b-42d3-a456-426614174000.png/../x',
    '123E4567-E89B-42D3-A456-426614174000.png',
    'uploads/123e4567-e89b-42d3-a456-426614174000.png',
  ])('rejects the invalid key %j', async (key) => {
    await expect(storage.delete(key)).rejects.toThrow('Invalid storage key');
  });
  describe('copy (ITN-21)', () => {
    it('copies a file under a new key with the same extension and bytes', async () => {
      const original = await storage.save(
        Buffer.from([0x89, 0x50, 0x4e, 0x47]),
        ImageMimeType.PNG,
      );

      const copy = await storage.copy(original.storageKey);

      expect(copy.storageKey).toMatch(new RegExp(`^${UUID}\\.png$`));
      expect(copy.storageKey).not.toBe(original.storageKey);
      expect(copy.url).toBe(`/uploads/${copy.storageKey}`);
      expect(await readFile(join(uploadDir, copy.storageKey))).toEqual(
        Buffer.from([0x89, 0x50, 0x4e, 0x47]),
      );
      expect(await readFile(join(uploadDir, original.storageKey))).toEqual(
        Buffer.from([0x89, 0x50, 0x4e, 0x47]),
      );
    });

    it('keeps a .jpg extension', async () => {
      const original = await storage.save(
        Buffer.from([0xff, 0xd8, 0xff]),
        ImageMimeType.JPEG,
      );

      expect((await storage.copy(original.storageKey)).storageKey).toMatch(
        new RegExp(`^${UUID}\\.jpg$`),
      );
    });

    it('keeps the copy when the original is deleted', async () => {
      const original = await storage.save(
        Buffer.from([0xff, 0xd8, 0xff]),
        ImageMimeType.JPEG,
      );
      const copy = await storage.copy(original.storageKey);

      await storage.delete(original.storageKey);

      expect(existsSync(join(uploadDir, original.storageKey))).toBe(false);
      expect(existsSync(join(uploadDir, copy.storageKey))).toBe(true);
    });

    it('rejects when the source file does not exist', async () => {
      await storage.save(Buffer.from([0xff, 0xd8, 0xff]), ImageMimeType.JPEG);

      await expect(
        storage.copy('123e4567-e89b-42d3-a456-426614174000.png'),
      ).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('does not read or write outside the upload directory', async () => {
      await storage.save(Buffer.from([0xff, 0xd8, 0xff]), ImageMimeType.JPEG);
      const outside = join(rootDir, 'secret.png');
      await writeFile(outside, 'secret');

      await expect(storage.copy('../secret.png')).rejects.toThrow(
        'Invalid storage key',
      );
      expect(await readdir(rootDir)).toEqual(
        expect.arrayContaining(['secret.png', 'uploads']),
      );
      expect(await readdir(rootDir)).toHaveLength(2);
      expect(await readdir(uploadDir)).toHaveLength(1);
    });

    it.each([
      '',
      'evil.png',
      '/etc/passwd',
      '..\\evil.png',
      '../123e4567-e89b-42d3-a456-426614174000.png',
      '123e4567-e89b-42d3-a456-426614174000.png/../x',
      '123e4567-e89b-42d3-a456-426614174000.gif',
    ])('rejects the invalid key %j', async (key) => {
      await expect(storage.copy(key)).rejects.toThrow('Invalid storage key');
    });
  });
});
