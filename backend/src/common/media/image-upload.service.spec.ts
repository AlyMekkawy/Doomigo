import { HttpException, HttpStatus } from '@nestjs/common';

import {
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_ENTITY,
} from '../../config/business.constants';
import { ImageMimeType } from '../schemas/image.schema';
import { ImageUploadService } from './image-upload.service';
import { StorageService } from './storage.service';

const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const pngFile = (size = 64) => {
  const buffer = Buffer.alloc(size);
  Buffer.from(PNG_HEADER).copy(buffer);
  return { buffer };
};

// Runs the call and returns the HttpException it throws, for checking status and body.
const caught = async (promise: Promise<unknown>): Promise<HttpException> => {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException);
    return error as HttpException;
  }
  throw new Error('expected the call to throw');
};

describe('ImageUploadService (GEN-08)', () => {
  let save: jest.Mock;
  let service: ImageUploadService;

  beforeEach(() => {
    save = jest.fn().mockResolvedValue({
      url: '/uploads/key.png',
      storageKey: 'key.png',
    });
    service = new ImageUploadService({ save } as unknown as StorageService);
  });

  it('rejects a missing file with 400 VALIDATION_FAILED', async () => {
    const error = await caught(service.processUpload(undefined, 0));

    expect(error.getStatus()).toBe(HttpStatus.BAD_REQUEST);
    expect(error.getResponse()).toEqual({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      details: { file: ['An image file is required'] },
    });
    expect(save).not.toHaveBeenCalled();
  });

  it('rejects an upload when the entity already has the maximum number of images', async () => {
    const error = await caught(
      service.processUpload(pngFile(), MAX_IMAGES_PER_ENTITY),
    );

    expect(error.getStatus()).toBe(HttpStatus.BAD_REQUEST);
    expect(error.getResponse()).toMatchObject({
      statusCode: 400,
      code: 'IMAGE_LIMIT_REACHED',
    });
    expect(save).not.toHaveBeenCalled();
  });

  it('allows the last image below the cap', async () => {
    await expect(
      service.processUpload(pngFile(), MAX_IMAGES_PER_ENTITY - 1),
    ).resolves.toMatchObject({ mimeType: ImageMimeType.PNG });
  });

  it('supports a cap of 1 (airline logo)', async () => {
    await expect(service.processUpload(pngFile(), 0, 1)).resolves.toBeDefined();

    const error = await caught(service.processUpload(pngFile(), 1, 1));
    expect(error.getResponse()).toMatchObject({
      code: 'IMAGE_LIMIT_REACHED',
      message:
        'At most 1 image is allowed; delete one before uploading another',
    });
  });

  it('rejects a file larger than 5 MB with 413 FILE_TOO_LARGE', async () => {
    const error = await caught(
      service.processUpload(pngFile(MAX_IMAGE_BYTES + 1), 0),
    );

    expect(error.getStatus()).toBe(HttpStatus.PAYLOAD_TOO_LARGE);
    expect(error.getResponse()).toEqual({
      statusCode: 413,
      code: 'FILE_TOO_LARGE',
      message: 'Images must be at most 5 MB',
    });
    expect(save).not.toHaveBeenCalled();
  });

  it('accepts a file of exactly 5 MB', async () => {
    await expect(
      service.processUpload(pngFile(MAX_IMAGE_BYTES), 0),
    ).resolves.toMatchObject({ sizeBytes: MAX_IMAGE_BYTES });
  });

  it('rejects text named .png with mimetype image/png', async () => {
    const file = {
      buffer: Buffer.from('definitely not an image'),
      originalname: 'photo.png',
      mimetype: 'image/png',
    };

    const error = await caught(service.processUpload(file, 0));

    expect(error.getStatus()).toBe(HttpStatus.BAD_REQUEST);
    expect(error.getResponse()).toEqual({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      details: { file: ['Only JPG or PNG images are allowed'] },
    });
    expect(save).not.toHaveBeenCalled();
  });

  it('stores a valid image and returns the detected type, not the client one', async () => {
    const file = {
      ...pngFile(100),
      originalname: 'x.jpg',
      mimetype: 'image/jpeg',
    };

    const image = await service.processUpload(file, 0);

    expect(save).toHaveBeenCalledWith(file.buffer, ImageMimeType.PNG);
    expect(image).toEqual({
      url: '/uploads/key.png',
      storageKey: 'key.png',
      mimeType: ImageMimeType.PNG,
      sizeBytes: 100,
      uploadedAt: expect.any(Date),
    });
  });
});
