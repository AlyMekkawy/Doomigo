import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, isValidObjectId } from 'mongoose';

import {
  ImageUploadService,
  type UploadedImageFile,
} from '../../common/media/image-upload.service';
import { imageLimitReached } from '../../common/media/media.errors';
import { orderImages } from '../../common/media/photo-order';
import { StorageService } from '../../common/media/storage.service';
import { MAX_IMAGES_PER_ENTITY } from '../../config/business.constants';
import {
  BlogService,
  postForbidden,
  postNotFound,
  type BlogPostView,
} from './blog.service';
import { BlogPost, BlogPostDocument } from './schemas/blog-post.schema';

interface OwnedPostImages {
  _id: Types.ObjectId;
  authorUserId: Types.ObjectId;
  images?: { _id: Types.ObjectId; storageKey: string }[];
}

const imageNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Image not found',
  });

// BLG-10: an author attaches images to their own post and removes them, through the shared
// GEN-08 pipeline. Kept apart from BlogService; ownership errors are BLG-04's.
@Injectable()
export class BlogImagesService {
  constructor(
    @InjectModel(BlogPost.name)
    private readonly postModel: Model<BlogPostDocument>,
    private readonly imageUploadService: ImageUploadService,
    private readonly storageService: StorageService,
    private readonly blogService: BlogService,
  ) {}

  // Ownership is checked before anything is stored, so a non-author's file never reaches
  // disk. The file is saved first, then attached: the URL a post stores always points to an
  // existing file. The push only matches while the post has fewer than 5 images, so two
  // uploads at once cannot make a sixth; if the push does not happen, the saved file is
  // deleted again so no orphan is left on disk.
  async addImage(
    authorId: string,
    postId: string,
    file: UploadedImageFile | undefined,
  ): Promise<BlogPostView> {
    const post = await this.findOwnedImages(authorId, postId);
    const saved = await this.imageUploadService.processUpload(
      file,
      post.images?.length ?? 0,
      MAX_IMAGES_PER_ENTITY,
    );

    let updated: BlogPostDocument | null;
    try {
      updated = await this.postModel
        .findOneAndUpdate(
          {
            _id: post._id,
            authorUserId: post.authorUserId,
            [`images.${MAX_IMAGES_PER_ENTITY - 1}`]: { $exists: false },
          },
          { $push: { images: { _id: new Types.ObjectId(), ...saved } } },
          { returnDocument: 'after', runValidators: true },
        )
        .exec();
    } catch (error) {
      await this.deleteStoredFiles([saved.storageKey]);
      throw error;
    }

    if (!updated) {
      await this.deleteStoredFiles([saved.storageKey]);
      const stillThere = await this.postModel
        .exists({ _id: post._id, authorUserId: post.authorUserId })
        .exec();
      if (!stillThere) throw postNotFound();
      throw imageLimitReached(MAX_IMAGES_PER_ENTITY);
    }
    return this.blogService.getMine(authorId, postId);
  }

  // The image is detached first and its file deleted after, so a post never points to a
  // missing file. Of two deletes at once only one pull matches; the other gets 404, so the
  // file is deleted once.
  async removeImage(
    authorId: string,
    postId: string,
    imageId: string,
  ): Promise<BlogPostView> {
    const post = await this.findOwnedImages(authorId, postId);
    if (!isValidObjectId(imageId)) throw imageNotFound();
    const image = (post.images ?? []).find(
      (stored) => stored._id.toString() === imageId,
    );
    if (!image) throw imageNotFound();

    const updated = await this.postModel
      .findOneAndUpdate(
        {
          _id: post._id,
          authorUserId: post.authorUserId,
          'images._id': image._id,
        },
        { $pull: { images: { _id: image._id } } },
        { returnDocument: 'after' },
      )
      .exec();
    // Another request removed it (or the post) first.
    if (!updated) throw imageNotFound();
    await this.deleteStoredFiles([image.storageKey]);
    return this.blogService.getMine(authorId, postId);
  }

  // BLG-10: the author picks the thumbnail (the first image) and the order. The write only
  // matches while the post still has exactly these images, so a parallel upload or removal
  // makes this a 409 instead of losing that change.
  async reorderImages(
    authorId: string,
    postId: string,
    imageIds: string[],
  ): Promise<BlogPostView> {
    const owned = await this.findOwnedImages(authorId, postId);
    const current = await this.postModel
      .findById(owned._id)
      .select({ images: 1 })
      .lean<Pick<BlogPost, 'images'>>()
      .exec();
    const images = current?.images ?? [];
    const ordered = orderImages(images, imageIds);
    if (!ordered) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: { imageIds: ["List each of the post's images exactly once"] },
      });
    }
    const updated = await this.postModel
      .findOneAndUpdate(
        {
          _id: owned._id,
          authorUserId: owned.authorUserId,
          images: { $size: images.length },
          'images._id': { $all: images.map((image) => image._id) },
        },
        { $set: { images: ordered } },
        { returnDocument: 'after' },
      )
      .exec();
    if (!updated) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: 'CONFLICT',
        message: 'The images changed at the same time; reload and try again',
      });
    }
    return this.blogService.getMine(authorId, postId);
  }

  // BLG-04's rule: unknown or malformed id -> 404; someone else's post -> 403.
  private async findOwnedImages(
    authorId: string,
    postId: string,
  ): Promise<OwnedPostImages> {
    if (!isValidObjectId(postId)) throw postNotFound();
    const post = await this.postModel
      .findById(postId)
      .select({ authorUserId: 1, 'images._id': 1, 'images.storageKey': 1 })
      .lean<OwnedPostImages>()
      .exec();
    if (!post) throw postNotFound();
    if (post.authorUserId.toString() !== authorId) throw postForbidden();
    return post;
  }

  // Best effort, as in BLG-04 remove(): the database is the source of truth, so a file that
  // cannot be deleted never fails the request.
  private async deleteStoredFiles(storageKeys: string[]): Promise<void> {
    await Promise.allSettled(
      storageKeys.map((storageKey) => this.storageService.delete(storageKey)),
    );
  }
}
