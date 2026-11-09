import {
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import {
  ClientSession,
  Connection,
  Model,
  QueryFilter,
  Types,
  isValidObjectId,
} from 'mongoose';

import type {
  Paginated,
  PaginationQueryDto,
} from '../../common/dto/pagination-query.dto';
import { withTransaction } from '../../common/database/with-transaction';
import { StorageService } from '../../common/media/storage.service';
import { DEFAULT_PAGE_LIMIT } from '../../config/business.constants';
import { AccountStatus } from '../users/users.enums';
import { DELETED_USER_NAME, UsersService } from '../users/users.service';
import { BlogPostStatus } from './blog.enums';
import { CreateCommentDto } from './dto/create-comment.dto';
import { UpdateCommentDto } from './dto/update-comment.dto';
import { CreatePostDto } from './dto/create-post.dto';
import type { ListPostsQueryDto } from './dto/list-posts-query.dto';
import type { UpdatePostDto } from './dto/update-post.dto';
import { BlogPost, BlogPostDocument } from './schemas/blog-post.schema';
import { Comment, CommentDocument } from './schemas/comment.schema';
import { Like, LikeDocument } from './schemas/like.schema';

const MAX_SLUG_ATTEMPTS = 5;

// ACC-12: comments by a deactivated (or missing) account are shown under this name, with no id.
// Shared with hotel reviews, so it lives in the users module.
export { DELETED_USER_NAME };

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
  // GEN-10: hidden by moderation; the post then shows only to its author (and admins).
  isHidden: boolean;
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
  // GEN-10: hidden by moderation, so it doesn't show publicly.
  isHidden: boolean;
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

// BLG-04: the post exists, but belongs to someone else.
const commentNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Comment not found',
  });

const commentForbidden = () =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'FORBIDDEN',
    message: 'You can only change your own comments',
  });

const postForbidden = () =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'FORBIDDEN',
    message: 'You can only change your own posts',
  });

interface OwnedPost {
  _id: Types.ObjectId;
  authorUserId: Types.ObjectId;
  publishedAt: Date | null;
  images: { storageKey: string }[];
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
  moderation?: { isHidden?: boolean };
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
    private readonly storageService: StorageService,
    @InjectConnection() private readonly connection: Connection,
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
          'moderation.isHidden': 1,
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
        isHidden: post.moderation?.isHidden ?? false,
      })),
      page,
      limit,
      total,
    };
  }

  // BLG-04: the author opens one of their own posts to edit it, drafts and posts hidden by
  // moderation included (GEN-10: hidden content stays visible to its author).
  // Unknown or malformed id -> 404; someone else's post -> 403.
  async getMine(authorId: string, id: string): Promise<BlogPostView> {
    if (!isValidObjectId(id)) throw postNotFound();
    const post = await this.postModel.findById(id).exec();
    if (!post) throw postNotFound();
    if (post.authorUserId.toString() !== authorId) throw postForbidden();
    return this.toView(post);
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

  // BLG-05: a registered user comments on a post that is publicly visible (published, not
  // hidden, author not deactivated per ACC-12). The comment insert and the commentCount
  // $inc share one transaction (SCHEMA §10.1); a 404 thrown inside rolls the $inc back.
  async addComment(
    postId: string,
    userId: string,
    dto: CreateCommentDto,
  ): Promise<PostCommentItem> {
    if (!isValidObjectId(postId)) throw postNotFound();

    return withTransaction(this.connection, async (session) => {
      const visible = {
        _id: postId,
        status: BlogPostStatus.PUBLISHED,
        'moderation.isHidden': false,
      };
      const post = await this.postModel
        .findOne(visible, { authorUserId: 1 }, { session })
        .lean<{ _id: Types.ObjectId; authorUserId: Types.ObjectId }>()
        .exec();
      if (!post) throw postNotFound();

      const postAuthorId = post.authorUserId.toString();
      const users = await this.usersService.findPublicAuthorsByIds([
        postAuthorId,
        userId,
      ]);
      const postAuthor = users.get(postAuthorId);
      if (!postAuthor || postAuthor.status === AccountStatus.DEACTIVATED) {
        throw postNotFound();
      }

      const [comment] = await this.commentModel.create(
        [
          {
            postId: post._id,
            authorUserId: new Types.ObjectId(userId),
            body: dto.body,
          },
        ],
        { session },
      );

      // Last write of the transaction: the post document is locked for the shortest time,
      // which keeps write conflicts between concurrent commenters rare. The filter is
      // repeated so a post unpublished or hidden meanwhile aborts the whole transaction.
      const counted = await this.postModel
        .updateOne(visible, { $inc: { commentCount: 1 } }, { session })
        .exec();
      if (counted.matchedCount === 0) throw postNotFound();

      return {
        id: comment.id as string,
        author: {
          id: userId,
          name: users.get(userId)?.name ?? DELETED_USER_NAME,
        },
        body: comment.body,
        createdAt: (comment as unknown as { createdAt: Date }).createdAt,
        editedAt: comment.editedAt ?? null,
      };
    });
  }

  // BLG-04: only the fields sent change. The slug is kept so existing links still work.
  // publishedAt follows SCHEMA §9.1: set on the first publish, never changed afterwards
  // (unpublishing to DRAFT and republishing keep it). A hidden post stays hidden.
  async update(
    authorId: string,
    id: string,
    dto: UpdatePostDto,
  ): Promise<BlogPostView> {
    const existing = await this.findOwned(authorId, id);

    const fields: Partial<
      Pick<BlogPost, 'title' | 'body' | 'tags' | 'status' | 'publishedAt'>
    > = {};
    if (dto.title !== undefined) fields.title = dto.title;
    if (dto.body !== undefined) fields.body = dto.body;
    if (dto.tags !== undefined) fields.tags = dto.tags;
    if (dto.status !== undefined) {
      fields.status = dto.status;
      fields.publishedAt = resolvePublishedAt(
        existing.publishedAt ?? null,
        dto.status,
        new Date(),
      );
    }

    const updated = await this.postModel
      .findOneAndUpdate(
        { _id: existing._id, authorUserId: existing.authorUserId },
        { $set: fields },
        { returnDocument: 'after', runValidators: true },
      )
      .exec();
    // Deleted between the ownership check and the write.
    if (!updated) throw postNotFound();
    return this.toView(updated);
  }

  // BLG-04: hard delete (SCHEMA §10.2) cascading to the post's comments and likes, and
  // to its stored image files. The owner-guarded post delete runs first, so a failure in
  // the cascade can only leave unreachable rows behind, never a half-deleted visible post.
  async remove(authorId: string, id: string): Promise<void> {
    const existing = await this.findOwned(authorId, id);

    // The post and its comments and likes go together or not at all (SCHEMA §10.1), so a
    // comment added while the post is being deleted cannot be left behind.
    await withTransaction(this.connection, async (session) => {
      const result = await this.postModel
        .deleteOne(
          { _id: existing._id, authorUserId: existing.authorUserId },
          { session },
        )
        .exec();
      if (result.deletedCount === 0) throw postNotFound();

      await this.commentModel
        .deleteMany({ postId: existing._id }, { session })
        .exec();
      await this.likeModel
        .deleteMany({ postId: existing._id }, { session })
        .exec();
    });
    // TODO(reporting ticket): resolve the post's OPEN content reports with action DELETED
    // (SCHEMA §9.1). ContentReport is owned by AdministrationModule and reports cannot be
    // created yet.

    // Best effort: a storage failure must not undo or fail an already-committed delete.
    await Promise.allSettled(
      (existing.images ?? []).map((image) =>
        this.storageService.delete(image.storageKey),
      ),
    );
  }

  // BLG-04: unknown or malformed id -> 404; someone else's post -> 403.
  private async findOwned(authorId: string, id: string): Promise<OwnedPost> {
    if (!isValidObjectId(id)) throw postNotFound();
    const post = await this.postModel
      .findById(id)
      .select({ authorUserId: 1, publishedAt: 1, 'images.storageKey': 1 })
      .lean<OwnedPost>()
      .exec();
    if (!post) throw postNotFound();
    if (post.authorUserId.toString() !== authorId) throw postForbidden();
    return post;
  }

  // BLG-07: the comment must exist and not be hidden, its post must be visible (PUBLISHED, not
  // hidden, author active), and the caller must be the comment's author. 404 is checked before 403.
  private async findManageableComment(
    commentId: string,
    userId: string,
    session?: ClientSession,
  ): Promise<{ postId: Types.ObjectId }> {
    if (!isValidObjectId(commentId)) throw commentNotFound();

    const comment = await this.commentModel
      .findOne(
        { _id: commentId, 'moderation.isHidden': false },
        { postId: 1, authorUserId: 1 },
        { session },
      )
      .lean<{ postId: Types.ObjectId; authorUserId: Types.ObjectId }>()
      .exec();
    if (!comment) throw commentNotFound();

    const post = await this.postModel
      .findOne(
        {
          _id: comment.postId,
          status: BlogPostStatus.PUBLISHED,
          'moderation.isHidden': false,
        },
        { authorUserId: 1 },
        { session },
      )
      .lean<{ authorUserId: Types.ObjectId }>()
      .exec();
    if (!post) throw commentNotFound();

    const postAuthorId = post.authorUserId.toString();
    const postAuthor = (
      await this.usersService.findPublicAuthorsByIds([postAuthorId])
    ).get(postAuthorId);
    if (!postAuthor || postAuthor.status === AccountStatus.DEACTIVATED) {
      throw commentNotFound();
    }

    if (comment.authorUserId.toString() !== userId) throw commentForbidden();
    return { postId: comment.postId };
  }

  // BLG-07: only the author edits; editedAt is set.
  async updateComment(
    commentId: string,
    userId: string,
    dto: UpdateCommentDto,
  ): Promise<PostCommentItem> {
    await this.findManageableComment(commentId, userId);

    const updated = await this.commentModel
      .findOneAndUpdate(
        {
          _id: commentId,
          authorUserId: new Types.ObjectId(userId),
          'moderation.isHidden': false,
        },
        { $set: { body: dto.body, editedAt: new Date() } },
        { new: true },
      )
      .lean<StoredComment>()
      .exec();
    if (!updated) throw commentNotFound();

    const author = (
      await this.usersService.findPublicAuthorsByIds([userId])
    ).get(userId);
    return {
      id: updated._id.toString(),
      author: { id: userId, name: author?.name ?? DELETED_USER_NAME },
      body: updated.body,
      createdAt: updated.createdAt,
      editedAt: updated.editedAt ?? null,
    };
  }

  // BLG-07: only the author deletes (hard delete); commentCount drops in the same transaction.
  async deleteComment(commentId: string, userId: string): Promise<void> {
    if (!isValidObjectId(commentId)) throw commentNotFound();

    await withTransaction(this.connection, async (session) => {
      const { postId } = await this.findManageableComment(
        commentId,
        userId,
        session,
      );
      const deleted = await this.commentModel
        .deleteOne(
          { _id: commentId, authorUserId: new Types.ObjectId(userId) },
          { session },
        )
        .exec();
      if (deleted.deletedCount === 0) throw commentNotFound();

      // Last write of the transaction, as in addComment.
      await this.postModel
        .updateOne({ _id: postId }, { $inc: { commentCount: -1 } }, { session })
        .exec();
    });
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
      isHidden: post.moderation?.isHidden ?? false,
      createdAt: (post as unknown as { createdAt?: Date }).createdAt,
      updatedAt: (post as unknown as { updatedAt?: Date }).updatedAt,
    };
  }
}
