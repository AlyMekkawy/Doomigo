import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model, Types } from 'mongoose';

import type {
  Paginated,
  PaginationQueryDto,
} from '../../common/dto/pagination-query.dto';
import { DEFAULT_PAGE_LIMIT } from '../../config/business.constants';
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

export interface MyPostListItem {
  id: string;
  slug: string;
  title: string;
  status: BlogPostStatus;
  publishedAt: Date | null;
  createdAt: Date;
  likeCount: number;
  commentCount: number;
}

interface StoredMyPost {
  _id: Types.ObjectId;
  slug: string;
  title: string;
  status: BlogPostStatus;
  publishedAt: Date | null;
  createdAt: Date;
  likeCount: number;
  commentCount: number;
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

  // Author's own posts: drafts and published, hidden ones included (owners may
  // still see moderated posts), newest first. Counters are denormalized.
  async listMine(
    userId: string,
    query: PaginationQueryDto,
  ): Promise<Paginated<MyPostListItem>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? DEFAULT_PAGE_LIMIT;
    const filter = { authorUserId: new Types.ObjectId(userId) };

    const [posts, total] = await Promise.all([
      this.postModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .select({
          slug: 1,
          title: 1,
          status: 1,
          publishedAt: 1,
          createdAt: 1,
          likeCount: 1,
          commentCount: 1,
        })
        .lean<StoredMyPost[]>()
        .exec(),
      this.postModel.countDocuments(filter).exec(),
    ]);

    return {
      items: posts.map((post) => ({
        id: post._id.toString(),
        slug: post.slug,
        title: post.title,
        status: post.status,
        publishedAt: post.publishedAt ?? null,
        createdAt: post.createdAt,
        likeCount: post.likeCount,
        commentCount: post.commentCount,
      })),
      page,
      limit,
      total,
    };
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
      likeCount: post.likeCount,
      commentCount: post.commentCount,
      createdAt: (post as unknown as { createdAt?: Date }).createdAt,
      updatedAt: (post as unknown as { updatedAt?: Date }).updatedAt,
    };
  }
}
