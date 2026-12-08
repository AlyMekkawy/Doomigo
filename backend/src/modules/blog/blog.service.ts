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
  ProjectionType,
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
import {
  hiddenItemsFilter,
  seesHidden,
  type Viewer,
} from '../../common/moderation/hidden-visibility';
import type {
  ContentRemovedHandler,
  ModerationDeleteResult,
  ModerationHideInput,
  ModerationTarget,
} from '../../common/moderation/moderation-target';
import { escapeRegex } from '../itineraries/public-itineraries.service';
import {
  BLOG_EXCERPT_LENGTH,
  DEFAULT_PAGE_LIMIT,
} from '../../config/business.constants';
import { Visibility } from '../itineraries/itineraries.enums';
import {
  ItinerariesService,
  itineraryNotFound,
} from '../itineraries/itineraries.service';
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
  // BLG-09: the start of the body (excerptOf).
  excerpt: string;
}

// BLG-06: the caller's like state and the post's like count after the request.
export interface LikeState {
  postId: string;
  liked: boolean;
  likeCount: number;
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
  // Visible comments only (a hidden one is counted out when hidden, GEN-10).
  commentCount: number;
  // GEN-10: true only for the author or an admin opening a hidden post.
  isHidden: boolean;
  // BLG-13: the linked itinerary, only while it is PUBLIC (ITN-20) and its owner is not
  // deactivated (ACC-12); otherwise null.
  itinerary: { id: string; title: string } | null;
  // BLG-06: whether the signed-in viewer has liked the post, so the like toggle starts in the
  // right state. Always false for guests.
  likedByMe: boolean;
  // GEN-05: comments are paginated, oldest first (BLG-05: chronological order).
  comments: Paginated<PostPageComment>;
}

// GEN-10: on the post page, a hidden comment appears (flagged) to its author and admins only.
export interface PostPageComment extends PostCommentItem {
  isHidden: boolean;
}

// BLG-10: an attached image as its author sees it; the id is what DELETE takes. The
// storage key is never exposed.
export interface PostImageView {
  id: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: Date;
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
  images: PostImageView[];
  likeCount: number;
  commentCount: number;
  // GEN-10: hidden by moderation; the post then shows only to its author (and admins).
  isHidden: boolean;
  // BLG-13: the id the author linked, whatever its current visibility.
  itineraryId: string | null;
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

// A post as the list aggregation returns it: the start of the body, for the excerpt, and
// whether the body goes on past it.
interface StoredListPost extends StoredPost {
  excerptSource?: string;
  bodyContinues?: boolean;
}

// BLG-02: newest first. BLG-09 search: interaction score (likes + comments) first, newest on a
// tie. _id last, so pages never overlap.
const NEWEST_FIRST = { publishedAt: -1, _id: -1 } as const;
const BY_INTERACTION = {
  interactionScore: -1,
  publishedAt: -1,
  _id: -1,
} as const;

// The start of the body read for an excerpt, in code points: more than BLOG_EXCERPT_LENGTH,
// since collapsing whitespace shortens it. The aggregation also says whether the body goes on
// past it, so a cut body always gets its "…".
const EXCERPT_SOURCE_LENGTH = BLOG_EXCERPT_LENGTH * 4;

// User-perceived characters (grapheme clusters): an emoji such as a flag or a family is one
// character and is never split.
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
export const charactersOf = (text: string): string[] =>
  Array.from(graphemes.segment(text), ({ segment }) => segment);

// BLG-09: the start of the body as plain running text: whitespace collapsed, at most
// BLOG_EXCERPT_LENGTH characters, cut at a word when that keeps at least half, with "…" when
// shortened. `continues`: the body goes on past `source` (only its start was read).
export const excerptOf = (source: string, continues = false): string => {
  // The read may have stopped inside a character: drop that last, possibly partial, one
  // before anything else (it may also be whitespace, which is then simply gone).
  const read = continues ? charactersOf(source).slice(0, -1).join('') : source;
  const text = read.replace(/\s+/g, ' ').trim();
  const chars = charactersOf(text);
  if (!continues && chars.length <= BLOG_EXCERPT_LENGTH) return text;
  const cut = chars.slice(0, BLOG_EXCERPT_LENGTH).join('');
  const lastSpace = cut.lastIndexOf(' ');
  const atWord = lastSpace >= cut.length / 2 ? cut.slice(0, lastSpace) : cut;
  return `${atWord.trimEnd()}…`;
};

interface StoredPostDetail extends StoredPost {
  body: string;
  itineraryId?: Types.ObjectId | null;
}

interface StoredComment {
  _id: Types.ObjectId;
  authorUserId: Types.ObjectId;
  body: string;
  createdAt: Date;
  editedAt: Date | null;
  moderation?: { isHidden?: boolean };
}

export const postNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Post not found',
  });

// BLG-07: unknown or malformed comment id.
const commentNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Comment not found',
  });

// BLG-07: the comment exists, but belongs to someone else.
const commentForbidden = () =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'FORBIDDEN',
    message: 'You can only change your own comments',
  });

// BLG-07 / GEN-10: the author still sees a comment a moderator hid, but cannot edit it.
const hiddenCommentLocked = () =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'FORBIDDEN',
    message:
      'A comment hidden by a moderator cannot be edited; you can delete it',
  });

interface OwnComment {
  postId: Types.ObjectId;
  authorUserId: Types.ObjectId;
  moderation?: { isHidden?: boolean };
}

// BLG-04: the post exists, but belongs to someone else.
export const postForbidden = () =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'FORBIDDEN',
    message: 'You can only change your own posts',
  });

// A post the public can see (BLG-02): published and not hidden. The author check (ACC-12)
// needs a user lookup, so it lives in BlogService.findVisiblePost.
const visiblePostFilter = (id: string | Types.ObjectId) => ({
  _id: id,
  status: BlogPostStatus.PUBLISHED,
  'moderation.isHidden': false,
});

// A duplicate-key error raised by the unique index on exactly these fields, so a clash on
// another unique index is not mistaken for this one.
const isDuplicateKeyOn = (error: unknown, ...fields: string[]): boolean => {
  const { code, keyPattern } = (error ?? {}) as {
    code?: number;
    keyPattern?: Record<string, unknown>;
  };
  if (code !== 11000 || !keyPattern) return false;
  const keys = Object.keys(keyPattern);
  return keys.length === fields.length && fields.every((f) => keys.includes(f));
};

interface VisiblePostBase {
  _id: Types.ObjectId;
  authorUserId: Types.ObjectId;
}

interface PostLikeCount extends VisiblePostBase {
  likeCount: number;
}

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
    private readonly itinerariesService: ItinerariesService,
  ) {}

  // GEN-10 / SCHEMA §9: set by the administration module, which closes the OPEN reports on
  // posts and comments deleted here. Unset (no administration module), nothing to close.
  private contentRemoved: ContentRemovedHandler | null = null;

  onContentRemoved(handler: ContentRemovedHandler): void {
    this.contentRemoved = handler;
  }

  // The ids of a post's comments, read in the deleting transaction (so a comment added in
  // parallel conflicts with the delete instead of being missed).
  private async commentIdsOf(
    postId: Types.ObjectId | string,
    session: ClientSession,
  ): Promise<Types.ObjectId[]> {
    const rows = await this.commentModel
      .find({ postId }, { _id: 1 }, { session })
      .lean<{ _id: Types.ObjectId }[]>()
      .exec();
    return rows.map((row) => row._id);
  }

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
        if (!isDuplicateKeyOn(error, 'slug')) throw error;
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
    if (!query.q) return this.queryPostList(filter, page, limit);

    // BLG-09: the keyword in the title, a tag or the author's name (never the body), matched
    // literally. Author names live on the users, so they are turned into ids first; the
    // deactivated-author rule above still applies to them.
    const keyword = { $regex: escapeRegex(query.q), $options: 'i' };
    const authorIds = await this.usersService.findIdsByName(query.q);
    filter.$or = [
      { title: keyword },
      { tags: keyword },
      { authorUserId: { $in: authorIds } },
    ];
    return this.queryPostList(filter, page, limit, BY_INTERACTION);
  }

  // BLG-12: one author's published, not hidden posts, newest first. The caller has already
  // checked that the author exists and is not deactivated.
  async listPublishedByAuthor(
    authorId: string,
    page: number,
    limit: number,
  ): Promise<Paginated<PostListItem>> {
    return this.queryPostList(
      {
        status: BlogPostStatus.PUBLISHED,
        'moderation.isHidden': false,
        authorUserId: new Types.ObjectId(authorId),
      },
      page,
      limit,
    );
  }

  // One aggregation for the page and the total. aggregate does not cast, so filters use the
  // stored types (ObjectIds, enum strings).
  private async queryPostList(
    filter: QueryFilter<BlogPost>,
    page: number,
    limit: number,
    sort: Record<string, 1 | -1> = NEWEST_FIRST,
  ): Promise<Paginated<PostListItem>> {
    const [result] = await this.postModel
      .aggregate<{ items: StoredListPost[]; total: { count: number }[] }>([
        { $match: filter },
        // BLG-09: the interaction score (likes + comments).
        {
          $addFields: {
            interactionScore: { $add: ['$likeCount', '$commentCount'] },
          },
        },
        { $sort: sort },
        {
          $facet: {
            items: [
              { $skip: (page - 1) * limit },
              { $limit: limit },
              {
                $project: {
                  authorUserId: 1,
                  slug: 1,
                  title: 1,
                  publishedAt: 1,
                  tags: 1,
                  images: { $slice: ['$images', 1] },
                  likeCount: 1,
                  commentCount: 1,
                  // Enough of the body for the excerpt, without sending the whole body.
                  excerptSource: {
                    $substrCP: ['$body', 0, EXCERPT_SOURCE_LENGTH],
                  },
                  bodyContinues: {
                    $gt: [{ $strLenCP: '$body' }, EXCERPT_SOURCE_LENGTH],
                  },
                },
              },
            ],
            total: [{ $count: 'count' }],
          },
        },
      ])
      .exec();
    const posts = result?.items ?? [];
    const total = result?.total[0]?.count ?? 0;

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
        excerpt: excerptOf(post.excerptSource ?? '', post.bodyContinues),
      };
    });

    return { items, page, limit, total };
  }

  // BLG-02 public post page: same visibility as the list. Comments are paginated (GEN-05),
  // oldest first (BLG-05); hidden comments are left out, and a deactivated commenter is shown
  // as "Deleted user" with no id (ACC-12).
  // GEN-10: a hidden post opens for its author and admins (`viewer`), flagged isHidden; admins
  // also see every hidden comment, and any signed-in reader their own hidden comments.
  async getPublished(
    id: string,
    query: PaginationQueryDto,
    viewer?: Viewer,
  ): Promise<PostDetail> {
    const {
      post,
      author: postAuthor,
      isHidden,
    } = await this.findVisiblePost<StoredPostDetail>(
      id,
      {
        authorUserId: 1,
        slug: 1,
        title: 1,
        body: 1,
        publishedAt: 1,
        tags: 1,
        'images.url': 1,
        likeCount: 1,
        commentCount: 1,
        itineraryId: 1,
      },
      undefined,
      viewer,
    );
    const authorId = post.authorUserId.toString();

    const page = query.page ?? 1;
    const limit = query.limit ?? DEFAULT_PAGE_LIMIT;
    const commentFilter = {
      postId: post._id,
      ...hiddenItemsFilter(viewer, 'authorUserId'),
    };
    const [comments, commentTotal, linked, likedByMe] = await Promise.all([
      this.commentModel
        .find(commentFilter)
        .sort({ createdAt: 1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .select({
          authorUserId: 1,
          body: 1,
          createdAt: 1,
          editedAt: 1,
          'moderation.isHidden': 1,
        })
        .lean<StoredComment[]>()
        .exec(),
      this.commentModel.countDocuments(commentFilter).exec(),
      post.itineraryId
        ? this.itinerariesService.findLinkSummary(post.itineraryId.toString())
        : Promise.resolve(null),
      viewer
        ? this.likeModel
            .exists({
              postId: post._id,
              userId: new Types.ObjectId(viewer.id),
            })
            .exec()
            .then((like) => like !== null)
        : Promise.resolve(false),
    ]);

    // One user lookup covers the commenters and the linked itinerary's owner.
    const commenters = await this.usersService.findPublicAuthorsByIds([
      ...comments.map((comment) => comment.authorUserId.toString()),
      ...(linked ? [linked.ownerUserId] : []),
    ]);
    // BLG-13: checked on every read, so making the itinerary Private (ITN-20) or deactivating
    // its owner (ACC-12) removes it from the post page at once. A deleted itinerary shows null.
    const linkedOwner = linked ? commenters.get(linked.ownerUserId) : undefined;
    const itinerary =
      linked &&
      linked.visibility === Visibility.PUBLIC &&
      !linked.isHidden &&
      linkedOwner &&
      linkedOwner.status !== AccountStatus.DEACTIVATED
        ? { id: linked.id, title: linked.title }
        : null;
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
      isHidden,
      itinerary,
      likedByMe,
      comments: {
        items: comments.map((comment): PostPageComment => ({
          id: comment._id.toString(),
          author: commentAuthor(comment.authorUserId.toString()),
          body: comment.body,
          createdAt: comment.createdAt,
          editedAt: comment.editedAt ?? null,
          isHidden: comment.moderation?.isHidden ?? false,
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

  // BLG-06: a user likes a post at most once. The Like insert and the likeCount $inc share
  // one transaction (SCHEMA §10.1). Repeating the like is idempotent: the unique
  // { postId, userId } index rejects the insert, nothing is counted, and the current state
  // is returned with 200 (SCHEMA §9.3).
  async like(postId: string, userId: string): Promise<LikeState> {
    try {
      const likeCount = await withTransaction(
        this.connection,
        async (session) => {
          const { post } = await this.findVisiblePost(
            postId,
            { authorUserId: 1 },
            session,
          );
          await this.likeModel.create(
            [{ postId: post._id, userId: new Types.ObjectId(userId) }],
            { session },
          );
          // Last write, as in addComment: the post is locked for the shortest time, and the
          // repeated filter rolls the like back if the post was hidden or unpublished meanwhile.
          const counted = await this.postModel
            .findOneAndUpdate(
              visiblePostFilter(post._id),
              { $inc: { likeCount: 1 } },
              {
                returnDocument: 'after',
                projection: { likeCount: 1 },
                session,
              },
            )
            .lean<{ likeCount: number }>()
            .exec();
          if (!counted) throw postNotFound();
          return counted.likeCount;
        },
      );
      return { postId, liked: true, likeCount };
    } catch (error) {
      if (!isDuplicateKeyOn(error, 'postId', 'userId')) throw error;
      // Already liked (or a parallel request won the race): nothing was written.
      const { post } = await this.findVisiblePost<PostLikeCount>(postId, {
        authorUserId: 1,
        likeCount: 1,
      });
      return { postId, liked: true, likeCount: post.likeCount };
    }
  }

  // BLG-06: the user's own like is removed whatever the post's state now is (hidden, back to
  // draft, or its author deactivated), and likeCount goes down only if a like was actually
  // deleted (SCHEMA §9.3). With no like to remove, the post must be publicly visible, so this
  // endpoint does not reveal drafts or hidden posts the user never liked.
  async unlike(postId: string, userId: string): Promise<LikeState> {
    if (!isValidObjectId(postId)) throw postNotFound();
    const id = new Types.ObjectId(postId);

    const likeCount = await withTransaction(
      this.connection,
      async (session) => {
        const { deletedCount } = await this.likeModel
          .deleteOne(
            { postId: id, userId: new Types.ObjectId(userId) },
            { session },
          )
          .exec();
        if (deletedCount === 0) {
          const { post } = await this.findVisiblePost<PostLikeCount>(
            postId,
            { authorUserId: 1, likeCount: 1 },
            session,
          );
          return post.likeCount;
        }
        const counted = await this.postModel
          .findOneAndUpdate(
            { _id: id },
            { $inc: { likeCount: -1 } },
            { returnDocument: 'after', projection: { likeCount: 1 }, session },
          )
          .lean<{ likeCount: number }>()
          .exec();
        // Likes are deleted with their post (BLG-04), so this only happens in a race with a
        // post delete; the transaction rolls the like deletion back.
        if (!counted) throw postNotFound();
        return counted.likeCount;
      },
    );
    return { postId, liked: false, likeCount };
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
      Pick<
        BlogPost,
        'title' | 'body' | 'tags' | 'status' | 'publishedAt' | 'itineraryId'
      >
    > = {};
    if (dto.title !== undefined) fields.title = dto.title;
    if (dto.body !== undefined) fields.body = dto.body;
    if (dto.tags !== undefined) fields.tags = dto.tags;
    if (dto.itineraryId === null) fields.itineraryId = null;
    if (typeof dto.itineraryId === 'string') {
      await this.assertLinkable(authorId, dto.itineraryId);
      fields.itineraryId = new Types.ObjectId(dto.itineraryId);
    }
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
    // The files to delete come from the document actually deleted, not from the earlier
    // ownership read, so an image attached in between (BLG-10) is not left on disk.
    const deleted = await withTransaction(this.connection, async (session) => {
      const post = await this.postModel
        .findOneAndDelete(
          { _id: existing._id, authorUserId: existing.authorUserId },
          { session, projection: { 'images.storageKey': 1 } },
        )
        .lean<{ images?: { storageKey: string }[] }>()
        .exec();
      if (!post) throw postNotFound();

      const commentIds = await this.commentIdsOf(existing._id, session);
      await this.commentModel
        .deleteMany({ postId: existing._id }, { session })
        .exec();
      await this.likeModel
        .deleteMany({ postId: existing._id }, { session })
        .exec();
      // SCHEMA §9: deleting a post resolves its open reports, and those on its comments.
      await this.contentRemoved?.(
        [
          { type: 'BLOG_POST', ids: [existing._id] },
          { type: 'COMMENT', ids: commentIds },
        ],
        session,
      );
      return post;
    });

    // Best effort: a storage failure must not undo or fail an already-committed delete.
    await Promise.allSettled(
      (deleted.images ?? []).map((image) =>
        this.storageService.delete(image.storageKey),
      ),
    );
  }

  // BLG-13 (bonus): an author can link one of their own itineraries (private ones included),
  // or a PUBLIC one whose owner is not deactivated (ITN-20, ACC-12). Anything else, including
  // someone else's private itinerary, is the same 404 as a missing one, so its existence is
  // not revealed (ACC-11). What readers see is re-checked on every read (getPublished).
  private async assertLinkable(
    authorId: string,
    itineraryId: string,
  ): Promise<void> {
    const linked = await this.itinerariesService.findLinkSummary(itineraryId);
    if (!linked) throw itineraryNotFound();
    if (linked.ownerUserId === authorId) return;
    if (linked.visibility !== Visibility.PUBLIC || linked.isHidden) {
      throw itineraryNotFound();
    }

    const owner = (
      await this.usersService.findPublicAuthorsByIds([linked.ownerUserId])
    ).get(linked.ownerUserId);
    if (!owner || owner.status === AccountStatus.DEACTIVATED) {
      throw itineraryNotFound();
    }
  }

  // Public visibility, shared by the post page and likes (BLG-02, BLG-06): PUBLISHED, not
  // hidden, and an active author (ACC-12). A malformed or unknown id, or any other post, is
  // the same 404, so drafts and hidden posts are not revealed.
  // GEN-10: with a `viewer` (the post page only), a hidden post also opens for its author and
  // admins; every other caller (commenting, liking) leaves it out, so a hidden post stays closed
  // to them whoever asks.
  private async findVisiblePost<T extends VisiblePostBase = VisiblePostBase>(
    id: string,
    projection: ProjectionType<BlogPost>,
    session?: ClientSession,
    viewer?: Viewer,
  ): Promise<{
    post: T;
    author: { name: string; status: AccountStatus };
    isHidden: boolean;
  }> {
    if (!isValidObjectId(id)) throw postNotFound();

    const post = viewer
      ? await this.postModel
          .findOne(
            { _id: id, status: BlogPostStatus.PUBLISHED },
            {
              ...(projection as Record<string, unknown>),
              'moderation.isHidden': 1,
            },
            { session },
          )
          .lean<T & { moderation?: { isHidden?: boolean } }>()
          .exec()
      : await this.postModel
          .findOne(visiblePostFilter(id), projection, { session })
          .lean<T & { moderation?: { isHidden?: boolean } }>()
          .exec();
    if (!post) throw postNotFound();
    const isHidden = post.moderation?.isHidden ?? false;
    if (isHidden && !seesHidden(viewer, post.authorUserId)) {
      throw postNotFound();
    }

    const authorId = post.authorUserId.toString();
    const author = (
      await this.usersService.findPublicAuthorsByIds([authorId])
    ).get(authorId);
    if (!author || author.status === AccountStatus.DEACTIVATED) {
      throw postNotFound();
    }
    return { post, author, isHidden };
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

  // BLG-07: the caller's own comment, whatever the state of the comment or its post.
  // Unknown or malformed id -> 404; someone else's comment -> 403, except a comment hidden by
  // moderation, which stays 404 for everyone but its author (GEN-10: hidden content is
  // visible only to its author and admins).
  private async findOwnComment(
    commentId: string,
    userId: string,
    session?: ClientSession,
  ): Promise<OwnComment> {
    if (!isValidObjectId(commentId)) throw commentNotFound();

    const comment = await this.commentModel
      .findOne(
        { _id: commentId },
        { postId: 1, authorUserId: 1, 'moderation.isHidden': 1 },
        { session },
      )
      .lean<OwnComment>()
      .exec();
    if (!comment) throw commentNotFound();

    if (comment.authorUserId.toString() !== userId) {
      throw comment.moderation?.isHidden
        ? commentNotFound()
        : commentForbidden();
    }
    return comment;
  }

  // BLG-07: the author edits their comment while it can be seen: the post is public (BLG-02:
  // published, not hidden, active author) and the comment is not hidden by moderation, so a
  // moderator's decision cannot be edited around. editedAt is set.
  async updateComment(
    commentId: string,
    userId: string,
    dto: UpdateCommentDto,
  ): Promise<PostCommentItem> {
    const comment = await this.findOwnComment(commentId, userId);
    if (comment.moderation?.isHidden) throw hiddenCommentLocked();
    await this.findVisiblePost(comment.postId.toString(), { authorUserId: 1 });

    const updated = await this.commentModel
      .findOneAndUpdate(
        {
          _id: commentId,
          authorUserId: new Types.ObjectId(userId),
          'moderation.isHidden': false,
        },
        { $set: { body: dto.body, editedAt: new Date() } },
        { returnDocument: 'after' },
      )
      .lean<StoredComment>()
      .exec();
    // Deleted, or hidden by a moderator, between the check and the write.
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

  // BLG-07: the author can always delete their own comment (hard delete), even after the post
  // was hidden, unpublished or its author deactivated, or the comment was hidden, as a user can
  // always remove their own like (BLG-06). commentCount drops in the same transaction.
  async deleteComment(commentId: string, userId: string): Promise<void> {
    if (!isValidObjectId(commentId)) throw commentNotFound();

    await withTransaction(this.connection, async (session) => {
      // Read in the transaction, so a hide committed in parallel conflicts with this delete.
      const { postId, moderation } = await this.findOwnComment(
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
      // Already deleted by a parallel request: nothing more to undo.
      if (deleted.deletedCount === 0) throw commentNotFound();

      // SCHEMA §9: a deleted comment's open reports are resolved.
      await this.contentRemoved?.(
        [{ type: 'COMMENT', ids: [new Types.ObjectId(commentId)] }],
        session,
      );

      // A hidden comment was already taken out of commentCount when it was hidden (GEN-10).
      // The guard keeps the counter from going below zero should it ever have drifted.
      if (!moderation?.isHidden) {
        await this.postModel
          .updateOne(
            { _id: postId, commentCount: { $gt: 0 } },
            { $inc: { commentCount: -1 } },
            { session },
          )
          .exec();
      }
    });
  }

  // GEN-09 / GEN-10: moderation entry points for the administration module. They skip the
  // author checks and run in the caller's transaction.

  async findPostForModeration(id: string): Promise<ModerationTarget | null> {
    if (!isValidObjectId(id)) return null;
    const post = await this.postModel
      .findById(id, {
        authorUserId: 1,
        title: 1,
        status: 1,
        'moderation.isHidden': 1,
      })
      .lean<{
        _id: Types.ObjectId;
        authorUserId: Types.ObjectId;
        title: string;
        status: BlogPostStatus;
        moderation?: { isHidden?: boolean };
      }>()
      .exec();
    if (!post) return null;
    const isHidden = post.moderation?.isHidden ?? false;
    return {
      id: post._id,
      ownerId: post.authorUserId,
      excerpt: post.title,
      isHidden,
      // The author's account status (ACC-12) is checked by the caller for every type.
      isReportable: !isHidden && post.status === BlogPostStatus.PUBLISHED,
    };
  }

  // ACC-12: a deactivated author's posts are hidden from public reads.
  private async isActiveAuthor(userId: Types.ObjectId): Promise<boolean> {
    const id = userId.toString();
    const author = (await this.usersService.findPublicAuthorsByIds([id])).get(
      id,
    );
    return !!author && author.status !== AccountStatus.DEACTIVATED;
  }

  async hidePost(
    id: string,
    { adminId, reason }: ModerationHideInput,
    session: ClientSession,
  ): Promise<boolean> {
    const result = await this.postModel
      .updateOne(
        { _id: id, 'moderation.isHidden': { $ne: true } },
        {
          $set: {
            'moderation.isHidden': true,
            'moderation.hiddenAt': new Date(),
            'moderation.hiddenBy': new Types.ObjectId(adminId),
            'moderation.reason': reason ?? null,
          },
        },
        { session },
      )
      .exec();
    return result.modifiedCount > 0;
  }

  // Same cascade as remove(): comments and likes go with the post; image files after commit.
  async removePostForModeration(
    id: string,
    session: ClientSession,
  ): Promise<ModerationDeleteResult | null> {
    const post = await this.postModel
      .findOneAndDelete(
        { _id: id },
        { session, projection: { 'images.storageKey': 1 } },
      )
      .lean<{ images?: { storageKey: string }[] }>()
      .exec();
    if (!post) return null;
    const commentIds = await this.commentIdsOf(id, session);
    await this.commentModel.deleteMany({ postId: id }, { session }).exec();
    await this.likeModel.deleteMany({ postId: id }, { session }).exec();
    // The post's own reports are resolved by the admin action itself; its comments' here.
    await this.contentRemoved?.(
      [{ type: 'COMMENT', ids: commentIds }],
      session,
    );
    return {
      afterCommit: async () => {
        await Promise.allSettled(
          (post.images ?? []).map((image) =>
            this.storageService.delete(image.storageKey),
          ),
        );
      },
    };
  }

  async findCommentForModeration(id: string): Promise<ModerationTarget | null> {
    if (!isValidObjectId(id)) return null;
    const comment = await this.commentModel
      .findById(id, {
        postId: 1,
        authorUserId: 1,
        body: 1,
        'moderation.isHidden': 1,
      })
      .lean<{
        _id: Types.ObjectId;
        postId: Types.ObjectId;
        authorUserId: Types.ObjectId;
        body: string;
        moderation?: { isHidden?: boolean };
      }>()
      .exec();
    if (!comment) return null;
    const isHidden = comment.moderation?.isHidden ?? false;
    return {
      id: comment._id,
      ownerId: comment.authorUserId,
      excerpt: comment.body,
      isHidden,
      // Readers only see comments on a post they can open (BLG-02 / ACC-12), so a comment on
      // a draft, hidden or deactivated author's post cannot be reported either.
      isReportable: !isHidden && (await this.isPostVisible(comment.postId)),
    };
  }

  // The post page's rule (findVisiblePost) as a yes/no.
  private async isPostVisible(postId: Types.ObjectId): Promise<boolean> {
    const post = await this.postModel
      .findOne(visiblePostFilter(postId), { authorUserId: 1 })
      .lean<{ authorUserId: Types.ObjectId }>()
      .exec();
    return !!post && (await this.isActiveAuthor(post.authorUserId));
  }

  // A hidden comment leaves the post's public commentCount, which counts the comments readers
  // can see (GEN-10); deleting it later does not count it out again.
  async hideComment(
    id: string,
    { adminId, reason }: ModerationHideInput,
    session: ClientSession,
  ): Promise<boolean> {
    const hidden = await this.commentModel
      .findOneAndUpdate(
        { _id: id, 'moderation.isHidden': { $ne: true } },
        {
          $set: {
            'moderation.isHidden': true,
            'moderation.hiddenAt': new Date(),
            'moderation.hiddenBy': new Types.ObjectId(adminId),
            'moderation.reason': reason ?? null,
          },
        },
        { session, projection: { postId: 1 } },
      )
      .lean<{ postId: Types.ObjectId }>()
      .exec();
    if (!hidden) return false;
    await this.postModel
      .updateOne(
        { _id: hidden.postId, commentCount: { $gt: 0 } },
        { $inc: { commentCount: -1 } },
        { session },
      )
      .exec();
    return true;
  }

  async removeCommentForModeration(
    id: string,
    session: ClientSession,
  ): Promise<ModerationDeleteResult | null> {
    const comment = await this.commentModel
      .findOneAndDelete(
        { _id: id },
        { session, projection: { postId: 1, 'moderation.isHidden': 1 } },
      )
      .lean<{ postId: Types.ObjectId; moderation?: { isHidden?: boolean } }>()
      .exec();
    if (!comment) return null;
    // A hidden comment was already counted out when it was hidden.
    if (!comment.moderation?.isHidden) {
      await this.postModel
        .updateOne(
          { _id: comment.postId, commentCount: { $gt: 0 } },
          { $inc: { commentCount: -1 } },
          { session },
        )
        .exec();
    }
    return {};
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
      images: (post.images ?? []).map((image) => ({
        id: image._id.toString(),
        url: image.url,
        mimeType: image.mimeType,
        sizeBytes: image.sizeBytes,
        uploadedAt: image.uploadedAt,
      })),
      likeCount: post.likeCount,
      commentCount: post.commentCount,
      isHidden: post.moderation?.isHidden ?? false,
      itineraryId: post.itineraryId?.toString() ?? null,
      createdAt: (post as unknown as { createdAt?: Date }).createdAt,
      updatedAt: (post as unknown as { updatedAt?: Date }).updatedAt,
    };
  }
}
