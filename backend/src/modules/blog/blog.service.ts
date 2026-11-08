import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model, QueryFilter, Types, isValidObjectId } from 'mongoose';

import type {
  Paginated,
  PaginationQueryDto,
} from '../../common/dto/pagination-query.dto';
import { DEFAULT_PAGE_LIMIT } from '../../config/business.constants';
import { AccountStatus } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { BlogPostStatus } from './blog.enums';
import { CreatePostDto } from './dto/create-post.dto';
import type { ListPostsQueryDto } from './dto/list-posts-query.dto';
import { UpdatePostDto } from './dto/update-post.dto';
import { BlogPost, BlogPostDocument } from './schemas/blog-post.schema';
import { Comment, CommentDocument } from './schemas/comment.schema';
import { Like, LikeDocument } from './schemas/like.schema';

const MAX_SLUG_ATTEMPTS = 5;

// ACC-12: comments by a deactivated (or missing) account are shown under this name, with no id.
export const DELETED_USER_NAME = 'Deleted user';

export interface PostListItem {
  id: string;
  slug: string;
  title: string;
  author: { id: string; name: string };
  publishedAt: Date | null;
  tags: string[];
  thumbnail: string | null;
  likeCount: number;
  commentCount: number;
}

export interface PostCommentItem {
  id: string;
  // ACC-12: { id: null, name: 'Deleted user' } when the commenter is deactivated.
  author: { id: string | null; name: string };
  body: string;
  createdAt: Date;
  editedAt: Date | null;
}

export interface PostDetail {
  id: string;
  slug: string;
  title: string;
  body: string;
  author: { id: string; name: string };
  publishedAt: Date | null;
  tags: string[];
  images: { url: string }[];
  likeCount: number;
  commentCount: number;
  // GEN-05: comments are paginated, oldest first (BLG-05: chronological order).
  comments: Paginated<PostCommentItem>;
}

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

interface StoredPost {
  _id: Types.ObjectId;
  authorUserId: Types.ObjectId;
  slug: string;
  title: string;
  publishedAt: Date | null;
  tags: string[];
  images: { url: string }[];
  likeCount: number;
  commentCount: number;
}

interface StoredPostDetail extends StoredPost {
  body: string;
}

interface StoredComment {
  _id: Types.ObjectId;
  authorUserId: Types.ObjectId;
  body: string;
  createdAt: Date;
  editedAt: Date | null;
}

const postNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Post not found',
  });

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
    @InjectModel(Comment.name)
    private readonly commentModel: Model<CommentDocument>,
    @InjectModel(Like.name)
    private readonly likeModel: Model<LikeDocument>,
    private readonly usersService: UsersService,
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
          JSON.stringify(
            (error as { keyPattern?: unknown }).keyPattern ?? {},
          ).includes('slug');
        if (!duplicate) throw error;
        lastError = error;
      }
    }

    throw lastError;
  }

  // BLG-04: only the author can edit. Ownership is part of the filter, so another user's post
  // (or an unknown id) is reported as not found. The slug stays the same so links keep working.
  async update(
    userId: string,
    id: string,
    dto: UpdatePostDto,
  ): Promise<BlogPostView> {
    if (!isValidObjectId(id)) throw postNotFound();
    const filter = { _id: id, authorUserId: new Types.ObjectId(userId) };

    const current = await this.postModel
      .findOne(filter)
      .select({ status: 1, publishedAt: 1 })
      .lean<{ status: BlogPostStatus; publishedAt: Date | null }>()
      .exec();
    if (!current) throw postNotFound();

    const fields: Record<string, unknown> = {};
    if (dto.title !== undefined) fields.title = dto.title;
    if (dto.body !== undefined) fields.body = dto.body;
    if (dto.tags !== undefined) fields.tags = dto.tags;
    if (dto.status !== undefined) {
      fields.status = dto.status;
      fields.publishedAt = resolvePublishedAt(
        current.publishedAt ?? null,
        dto.status,
        new Date(),
      );
    }

    const post = await this.postModel
      .findOneAndUpdate(
        filter,
        { $set: fields },
        { returnDocument: 'after', runValidators: true },
      )
      .exec();
    if (!post) throw postNotFound();
    return this.toView(post);
  }

  // BLG-04: the author deletes their own post, with its comments and likes.
  // TODO: also resolve open reports on the post once the reports module is available here.
  async remove(userId: string, id: string): Promise<void> {
    if (!isValidObjectId(id)) throw postNotFound();

    const result = await this.postModel
      .deleteOne({ _id: id, authorUserId: new Types.ObjectId(userId) })
      .exec();
    if (result.deletedCount === 0) throw postNotFound();

    const postId = new Types.ObjectId(id);
    await Promise.all([
      this.commentModel.deleteMany({ postId }).exec(),
      this.likeModel.deleteMany({ postId }).exec(),
    ]);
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

  // BLG-02 public list: only PUBLISHED, not hidden posts by active authors, newest first,
  // optional tag filter. ACC-12: posts by deactivated authors are left out of the page and the total.
  async listPublished(
    query: ListPostsQueryDto,
  ): Promise<Paginated<PostListItem>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? DEFAULT_PAGE_LIMIT;

    const deactivatedIds = await this.usersService.findDeactivatedUserIds();
    const filter: QueryFilter<BlogPost> = {
      status: BlogPostStatus.PUBLISHED,
      'moderation.isHidden': false,
      authorUserId: { $nin: deactivatedIds },
    };
    if (query.tag) filter.tags = query.tag;

    const [posts, total] = await Promise.all([
      this.postModel
        .find(filter)
        .sort({ publishedAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .select({
          authorUserId: 1,
          slug: 1,
          title: 1,
          publishedAt: 1,
          tags: 1,
          images: { $slice: 1 },
          likeCount: 1,
          commentCount: 1,
        })
        .lean<StoredPost[]>()
        .exec(),
      this.postModel.countDocuments(filter).exec(),
    ]);

    const authors = await this.usersService.findPublicAuthorsByIds(
      posts.map((post) => post.authorUserId.toString()),
    );

    const items = posts.map((post): PostListItem => {
      const authorId = post.authorUserId.toString();
      return {
        id: post._id.toString(),
        slug: post.slug,
        title: post.title,
        author: {
          id: authorId,
          name: authors.get(authorId)?.name ?? DELETED_USER_NAME,
        },
        publishedAt: post.publishedAt,
        tags: post.tags,
        thumbnail: post.images[0]?.url ?? null,
        likeCount: post.likeCount,
        commentCount: post.commentCount,
      };
    });

    return { items, page, limit, total };
  }

  // BLG-02 public post page: same visibility as the list. Comments are paginated (GEN-05),
  // oldest first (BLG-05); hidden comments are left out, and a deactivated commenter is shown
  // as "Deleted user" with no id (ACC-12).
  async getPublished(
    id: string,
    query: PaginationQueryDto,
  ): Promise<PostDetail> {
    if (!isValidObjectId(id)) throw postNotFound();

    const post = await this.postModel
      .findOne({
        _id: id,
        status: BlogPostStatus.PUBLISHED,
        'moderation.isHidden': false,
      })
      .select({
        authorUserId: 1,
        slug: 1,
        title: 1,
        body: 1,
        publishedAt: 1,
        tags: 1,
        'images.url': 1,
        likeCount: 1,
        commentCount: 1,
      })
      .lean<StoredPostDetail>()
      .exec();
    if (!post) throw postNotFound();

    const authorId = post.authorUserId.toString();
    const postAuthor = (
      await this.usersService.findPublicAuthorsByIds([authorId])
    ).get(authorId);
    // ACC-12: a deactivated author's posts are hidden.
    if (!postAuthor || postAuthor.status === AccountStatus.DEACTIVATED) {
      throw postNotFound();
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? DEFAULT_PAGE_LIMIT;
    const commentFilter = { postId: post._id, 'moderation.isHidden': false };
    const [comments, commentTotal] = await Promise.all([
      this.commentModel
        .find(commentFilter)
        .sort({ createdAt: 1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .select({ authorUserId: 1, body: 1, createdAt: 1, editedAt: 1 })
        .lean<StoredComment[]>()
        .exec(),
      this.commentModel.countDocuments(commentFilter).exec(),
    ]);

    const commenters = await this.usersService.findPublicAuthorsByIds(
      comments.map((comment) => comment.authorUserId.toString()),
    );
    const commentAuthor = (userId: string): PostCommentItem['author'] => {
      const user = commenters.get(userId);
      return user && user.status !== AccountStatus.DEACTIVATED
        ? { id: userId, name: user.name }
        : { id: null, name: DELETED_USER_NAME };
    };

    return {
      id: post._id.toString(),
      slug: post.slug,
      title: post.title,
      body: post.body,
      author: { id: authorId, name: postAuthor.name },
      publishedAt: post.publishedAt,
      tags: post.tags,
      images: post.images.map((image) => ({ url: image.url })),
      likeCount: post.likeCount,
      commentCount: post.commentCount,
      comments: {
        items: comments.map((comment): PostCommentItem => ({
          id: comment._id.toString(),
          author: commentAuthor(comment.authorUserId.toString()),
          body: comment.body,
          createdAt: comment.createdAt,
          editedAt: comment.editedAt ?? null,
        })),
        page,
        limit,
        total: commentTotal,
      },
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
