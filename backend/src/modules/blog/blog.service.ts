import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model, Types } from 'mongoose';

import { BlogPostStatus } from './blog.enums';
import { CreatePostDto } from './dto/create-post.dto';
import { BlogPost, BlogPostDocument } from './schemas/blog-post.schema';

const MAX_SLUG_ATTEMPTS = 5;

export interface BlogPostView {
  id: string;
  authorUserId: string;
  title: string;
  slug: string;
  body: string;
  status: BlogPostStatus;
  publishedAt: Date | null;
  tags: string[];
  images: {
    id: string;
    url: string;
    storageKey: string;
    mimeType: string;
    sizeBytes: number;
    uploadedAt: Date;
  }[];
  likeCount: number;
  commentCount: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export function buildSlug(title: string): string {
  const base = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  const suffix = randomBytes(4).toString('hex');
  return base ? `${base}-${suffix}` : `post-${suffix}`;
}

// SCHEMA §9.1: publishedAt is set on the first publish and never changes afterwards
// (also reused by future edit endpoints, e.g. a draft later published, or unpublished and republished).
export function resolvePublishedAt(
  currentPublishedAt: Date | null,
  nextStatus: BlogPostStatus,
  now: Date,
): Date | null {
  if (currentPublishedAt) return currentPublishedAt;
  return nextStatus === BlogPostStatus.PUBLISHED ? now : null;
}

@Injectable()
export class BlogService {
  constructor(
    @InjectModel(BlogPost.name)
    private readonly postModel: Model<BlogPostDocument>,
  ) {}

  // BLG-01: the author always comes from the authenticated user.
  async create(authorId: string, dto: CreatePostDto): Promise<BlogPostView> {
    const status = dto.status ?? BlogPostStatus.DRAFT;
    const now = new Date();

    // Exhausting the retries is a server-side fault, not a client error, so the last
    // duplicate-key error is rethrown (generic 500) instead of inventing a new error code.
    let lastError: unknown;
    for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt++) {
      try {
        const post = await this.postModel.create({
          authorUserId: new Types.ObjectId(authorId),
          title: dto.title,
          slug: buildSlug(dto.title),
          body: dto.body,
          status,
          publishedAt: resolvePublishedAt(null, status, now),
          tags: dto.tags ?? [],
          images: (dto.images ?? []).map((image) => ({
            url: image.url,
            storageKey: image.storageKey,
            mimeType: image.mimeType,
            sizeBytes: image.sizeBytes,
            uploadedAt: now,
          })),
        });
        return this.toView(post);
      } catch (error) {
        const duplicate =
          (error as { code?: number })?.code === 11000 &&
          JSON.stringify((error as { keyPattern?: unknown }).keyPattern ?? {})
            .includes('slug');
        if (!duplicate) throw error;
        lastError = error;
      }
    }

    throw lastError;
  }

  private toView(post: BlogPostDocument): BlogPostView {
    return {
      id: post.id as string,
      authorUserId: post.authorUserId.toString(),
      title: post.title,
      slug: post.slug,
      body: post.body,
      status: post.status,
      publishedAt: post.publishedAt,
      tags: post.tags,
      images: post.images.map((image) => ({
        id: image._id.toString(),
        url: image.url,
        storageKey: image.storageKey,
        mimeType: image.mimeType,
        sizeBytes: image.sizeBytes,
        uploadedAt: image.uploadedAt,
      })),
      likeCount: post.likeCount,
      commentCount: post.commentCount,
      createdAt: (post as unknown as { createdAt?: Date }).createdAt,
      updatedAt: (post as unknown as { updatedAt?: Date }).updatedAt,
    };
  }
}
