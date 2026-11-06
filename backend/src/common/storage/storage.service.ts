import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { Injectable } from '@nestjs/common';

import { UPLOADS_ROUTE, getUploadDir } from '../../config/business.constants';
import { ImageMimeType } from '../schemas/image.schema';

export interface StoredFile {
  url: string;
  storageKey: string;
}

const EXTENSIONS: Record<ImageMimeType, string> = {
  [ImageMimeType.JPEG]: 'jpg',
  [ImageMimeType.PNG]: 'png',
  [ImageMimeType.WEBP]: 'webp',
};

@Injectable()
export class StorageService {
  async save(buffer: Buffer, mimeType: ImageMimeType): Promise<StoredFile> {
    const directory = getUploadDir();
    await mkdir(directory, { recursive: true });

    const storageKey = `${randomUUID()}.${EXTENSIONS[mimeType]}`;
    await writeFile(join(directory, storageKey), buffer);

    return { url: `${UPLOADS_ROUTE}/${storageKey}`, storageKey };
  }

  async delete(storageKey: string): Promise<void> {
    await rm(join(getUploadDir(), basename(storageKey)), { force: true });
  }
}
