import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ImageMimeType } from '../schemas/image.schema';
import { PUBLIC_UPLOAD_PATH, resolveUploadDir } from './media.config';

const EXTENSIONS: Record<ImageMimeType, string> = {
  [ImageMimeType.PNG]: '.png',
  [ImageMimeType.JPEG]: '.jpg',
};

// Only keys this service generates: a v4 UUID plus a supported extension. Rules out "../" paths.
const STORAGE_KEY_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg)$/;

// GEN-08: stores uploaded images on the server's disk. Callers must check type and size first.
@Injectable()
export class StorageService {
  private readonly uploadDir: string;

  constructor(config: ConfigService) {
    this.uploadDir = resolveUploadDir(config);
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

  // ITN-21: copies a stored file under a new key (same extension), so the copy survives
  // deletion of the original. Same key check as delete(), so "../" paths are rejected.
  async copy(storageKey: string): Promise<{ url: string; storageKey: string }> {
    if (!STORAGE_KEY_REGEX.test(storageKey)) {
      throw new Error(`Invalid storage key: ${JSON.stringify(storageKey)}`);
    }
    const extension = storageKey.slice(storageKey.lastIndexOf('.'));
    const copyKey = `${randomUUID()}${extension}`;
    // COPYFILE_EXCL fails instead of overwriting if the target somehow already exists.
    await copyFile(
      join(this.uploadDir, storageKey),
      join(this.uploadDir, copyKey),
      constants.COPYFILE_EXCL,
    );
    return { url: `${PUBLIC_UPLOAD_PATH}/${copyKey}`, storageKey: copyKey };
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
