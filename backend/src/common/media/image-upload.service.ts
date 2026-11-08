import { Injectable } from '@nestjs/common';

import {
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_ENTITY,
} from '../../config/business.constants';
import { Image } from '../schemas/image.schema';
import { detectImageType } from './detect-image-type';
import {
  fileMissing,
  imageLimitReached,
  imageTooLarge,
  unsupportedImageType,
} from './media.errors';
import { StorageService } from './storage.service';

// The only part of Express.Multer.File this service reads; a Multer file is assignable to it.
export interface UploadedImageFile {
  buffer: Buffer;
}

// Everything an Image subdocument needs except its _id, which Mongoose assigns.
export type ImageFields = Omit<Image, '_id'>;

// GEN-08: validates an uploaded image and stores it. The caller pushes the result onto its entity.
@Injectable()
export class ImageUploadService {
  constructor(private readonly storage: StorageService) {}

  async processUpload(
    file: UploadedImageFile | undefined,
    currentCount: number,
    max: number = MAX_IMAGES_PER_ENTITY,
  ): Promise<ImageFields> {
    if (!file) {
      throw fileMissing();
    }
    if (currentCount >= max) {
      throw imageLimitReached(max);
    }
    // Multer already enforces this; checked again so the service is safe on its own.
    const sizeBytes = file.buffer.length;
    if (sizeBytes > MAX_IMAGE_BYTES) {
      throw imageTooLarge();
    }
    // The client's filename and Content-Type are ignored: only the bytes decide.
    const mimeType = detectImageType(file.buffer);
    if (!mimeType) {
      throw unsupportedImageType();
    }

    const { url, storageKey } = await this.storage.save(file.buffer, mimeType);
    return { url, storageKey, mimeType, sizeBytes, uploadedAt: new Date() };
  }
}
