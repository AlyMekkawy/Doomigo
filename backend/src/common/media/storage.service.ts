import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ImageMimeType } from '../schemas/image.schema';

const EXTENSIONS: Record<ImageMimeType, string> = {
  [ImageMimeType.PNG]: '.png',
  [ImageMimeType.JPEG]: '.jpg',
};

// Only keys this service generates: a v4 UUID plus a supported extension. Rules out "../" paths.
const STORAGE_KEY_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg)$/;

export const PUBLIC_UPLOAD_PATH = '/uploads';

// GEN-08: stores uploaded images on the server's disk. Callers must check type and size first.
@Injectable()
export class StorageService {
  private readonly uploadDir: string;

  constructor(config: ConfigService) {
    this.uploadDir = resolve(
      process.cwd(),
      config.get<string>('UPLOAD_DIR') || 'uploads',
    );
  }

  async save(
    buffer: Buffer,
    mimeType: ImageMimeType,
  ): Promise<{ url: string; storageKey: string }> {
    const storageKey = `${randomUUID()}${EXTENSIONS[mimeType]}`;
    await mkdir(this.uploadDir, { recursive: true });
    // "wx" fails instead of overwriting if the file somehow already exists.
    await writeFile(join(this.uploadDir, storageKey), buffer, { flag: 'wx' });
    return { url: `${PUBLIC_UPLOAD_PATH}/${storageKey}`, storageKey };
  }

  async delete(storageKey: string): Promise<void> {
    if (!STORAGE_KEY_REGEX.test(storageKey)) {
      throw new Error(`Invalid storage key: ${JSON.stringify(storageKey)}`);
    }
    try {
      await unlink(join(this.uploadDir, storageKey));
    } catch (error) {
      // Already gone: deleting twice is not an error.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
  }
}
