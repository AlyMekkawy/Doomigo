import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { ImageUploadService } from '../../common/media/image-upload.service';
import { StorageService } from '../../common/media/storage.service';
import { BlogImagesService } from './blog-images.service';
import { BlogService } from './blog.service';
import { BlogPost } from './schemas/blog-post.schema';

const AUTHOR_ID = new Types.ObjectId();
const OTHER_ID = new Types.ObjectId().toString();
const POST_ID = new Types.ObjectId();
const IMAGE_ID = new Types.ObjectId();
const VIEW = { id: POST_ID.toString() };
const FILE = { buffer: Buffer.from('png') };
const SAVED = {
  url: '/uploads/new.png',
  storageKey: 'new.png',
  mimeType: 'image/png',
  sizeBytes: 3,
  uploadedAt: new Date('2026-11-09T00:00:00.000Z'),
};

const chainOf = (result: unknown) => {
  const chain = {
    select: jest.fn(),
    lean: jest.fn(),
    exec: jest.fn().mockResolvedValue(result),
  };
  chain.select.mockReturnValue(chain);
  chain.lean.mockReturnValue(chain);
  return chain;
};
const execOf = (result: unknown) => ({
  exec: jest.fn().mockResolvedValue(result),
});

const owned = (imageCount: number, authorUserId = AUTHOR_ID) => ({
  _id: POST_ID,
  authorUserId,
  images: Array.from({ length: imageCount }, (_, index) => ({
    _id: index === 0 ? IMAGE_ID : new Types.ObjectId(),
    storageKey: `key-${index}.png`,
  })),
});

describe('BlogImagesService (BLG-10)', () => {
  let service: BlogImagesService;
  const model = {
    findById: jest.fn(),
    findOneAndUpdate: jest.fn(),
    exists: jest.fn(),
  };
  const imageUploadService = { processUpload: jest.fn() };
  const storageService = { delete: jest.fn() };
  const blogService = { getMine: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    storageService.delete.mockResolvedValue(undefined);
    blogService.getMine.mockResolvedValue(VIEW);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BlogImagesService,
        { provide: getModelToken(BlogPost.name), useValue: model },
        { provide: ImageUploadService, useValue: imageUploadService },
        { provide: StorageService, useValue: storageService },
        { provide: BlogService, useValue: blogService },
      ],
    }).compile();

    service = module.get(BlogImagesService);
  });

  describe('addImage', () => {
    it('returns 404 for a malformed or unknown post and stores nothing', async () => {
      await expect(
        service.addImage(AUTHOR_ID.toString(), 'not-an-id', FILE),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(model.findById).not.toHaveBeenCalled();

      model.findById.mockReturnValue(chainOf(null));
      await expect(
        service.addImage(AUTHOR_ID.toString(), POST_ID.toString(), FILE),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(imageUploadService.processUpload).not.toHaveBeenCalled();
    });

    it("returns BLG-04's 403 for someone else's post and stores nothing", async () => {
      model.findById.mockReturnValue(chainOf(owned(0)));

      const error = await service
        .addImage(OTHER_ID, POST_ID.toString(), FILE)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toEqual({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'You can only change your own posts',
      });
      expect(imageUploadService.processUpload).not.toHaveBeenCalled();
    });

    it('stores the file, then pushes it only while the post has fewer than 5 images', async () => {
      const chain = chainOf(owned(2));
      model.findById.mockReturnValue(chain);
      imageUploadService.processUpload.mockResolvedValue(SAVED);
      model.findOneAndUpdate.mockReturnValue(execOf({ _id: POST_ID }));

      await expect(
        service.addImage(AUTHOR_ID.toString(), POST_ID.toString(), FILE),
      ).resolves.toBe(VIEW);

      expect(chain.select).toHaveBeenCalledWith({
        authorUserId: 1,
        'images._id': 1,
        'images.storageKey': 1,
      });
      expect(imageUploadService.processUpload).toHaveBeenCalledWith(FILE, 2, 5);
      const [filter, update, options] = model.findOneAndUpdate.mock
        .calls[0] as [
        Record<string, unknown>,
        { $push: { images: Record<string, unknown> } },
        Record<string, unknown>,
      ];
      expect(filter).toEqual({
        _id: POST_ID,
        authorUserId: AUTHOR_ID,
        'images.4': { $exists: false },
      });
      expect(update.$push.images).toMatchObject(SAVED);
      expect(update.$push.images._id).toBeInstanceOf(Types.ObjectId);
      expect(options).toMatchObject({ runValidators: true });
      expect(storageService.delete).not.toHaveBeenCalled();
      expect(blogService.getMine).toHaveBeenCalledWith(
        AUTHOR_ID.toString(),
        POST_ID.toString(),
      );
    });

    it('deletes the saved file and returns IMAGE_LIMIT_REACHED when another upload filled the post', async () => {
      model.findById.mockReturnValue(chainOf(owned(4)));
      imageUploadService.processUpload.mockResolvedValue(SAVED);
      model.findOneAndUpdate.mockReturnValue(execOf(null));
      model.exists.mockReturnValue(execOf({ _id: POST_ID }));

      const error = await service
        .addImage(AUTHOR_ID.toString(), POST_ID.toString(), FILE)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'IMAGE_LIMIT_REACHED',
      });
      expect(storageService.delete).toHaveBeenCalledWith('new.png');
    });

    it('deletes the saved file and returns 404 when the post was deleted meanwhile', async () => {
      model.findById.mockReturnValue(chainOf(owned(0)));
      imageUploadService.processUpload.mockResolvedValue(SAVED);
      model.findOneAndUpdate.mockReturnValue(execOf(null));
      model.exists.mockReturnValue(execOf(null));

      await expect(
        service.addImage(AUTHOR_ID.toString(), POST_ID.toString(), FILE),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(storageService.delete).toHaveBeenCalledWith('new.png');
    });

    it('deletes the saved file and rethrows when the push fails', async () => {
      model.findById.mockReturnValue(chainOf(owned(0)));
      imageUploadService.processUpload.mockResolvedValue(SAVED);
      const failure = new Error('write failed');
      model.findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockRejectedValue(failure),
      });

      await expect(
        service.addImage(AUTHOR_ID.toString(), POST_ID.toString(), FILE),
      ).rejects.toBe(failure);
      expect(storageService.delete).toHaveBeenCalledWith('new.png');
    });

    it('passes upload errors on without touching the post', async () => {
      model.findById.mockReturnValue(chainOf(owned(5)));
      const limit = new BadRequestException({ code: 'IMAGE_LIMIT_REACHED' });
      imageUploadService.processUpload.mockRejectedValue(limit);

      await expect(
        service.addImage(AUTHOR_ID.toString(), POST_ID.toString(), FILE),
      ).rejects.toBe(limit);
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });
  });

  describe('removeImage', () => {
    it('pulls the image first, then deletes its file', async () => {
      model.findById.mockReturnValue(chainOf(owned(2)));
      const order: string[] = [];
      model.findOneAndUpdate.mockReturnValue({
        exec: jest.fn(() => {
          order.push('pull');
          return Promise.resolve({ _id: POST_ID });
        }),
      });
      storageService.delete.mockImplementation(() => {
        order.push('delete');
        return Promise.resolve();
      });

      await expect(
        service.removeImage(
          AUTHOR_ID.toString(),
          POST_ID.toString(),
          IMAGE_ID.toString(),
        ),
      ).resolves.toBe(VIEW);

      expect(model.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: POST_ID, authorUserId: AUTHOR_ID, 'images._id': IMAGE_ID },
        { $pull: { images: { _id: IMAGE_ID } } },
        { returnDocument: 'after' },
      );
      expect(storageService.delete).toHaveBeenCalledWith('key-0.png');
      expect(order).toEqual(['pull', 'delete']);
    });

    it('returns 404 for an image that is malformed or not on this post', async () => {
      model.findById.mockReturnValue(chainOf(owned(1)));

      for (const imageId of ['bad', new Types.ObjectId().toString()]) {
        await expect(
          service.removeImage(
            AUTHOR_ID.toString(),
            POST_ID.toString(),
            imageId,
          ),
        ).rejects.toBeInstanceOf(NotFoundException);
      }
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('returns 404 and deletes no file when another request removed it first', async () => {
      model.findById.mockReturnValue(chainOf(owned(1)));
      model.findOneAndUpdate.mockReturnValue(execOf(null));

      await expect(
        service.removeImage(
          AUTHOR_ID.toString(),
          POST_ID.toString(),
          IMAGE_ID.toString(),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(storageService.delete).not.toHaveBeenCalled();
    });

    it("returns 403 for someone else's post, before looking at the image", async () => {
      model.findById.mockReturnValue(chainOf(owned(1)));

      await expect(
        service.removeImage(OTHER_ID, POST_ID.toString(), 'bad'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('still succeeds when the file cannot be deleted', async () => {
      model.findById.mockReturnValue(chainOf(owned(1)));
      model.findOneAndUpdate.mockReturnValue(execOf({ _id: POST_ID }));
      storageService.delete.mockRejectedValue(new Error('disk'));

      await expect(
        service.removeImage(
          AUTHOR_ID.toString(),
          POST_ID.toString(),
          IMAGE_ID.toString(),
        ),
      ).resolves.toBe(VIEW);
    });
  });
});
