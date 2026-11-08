import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter, Types, isValidObjectId } from 'mongoose';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { ItinerariesService } from '../itineraries/itineraries.service';
import { UsersService } from '../users/users.service';
import { BlogPostStatus } from './blog.enums';
import type { ListPostsQueryDto } from './dto/list-posts-query.dto';
import { BlogPost, BlogPostDocument } from './schemas/blog-post.schema';
import { Comment, CommentDocument } from './schemas/comment.schema';

// Shown only if an author record is missing entirely (deactivated authors are filtered out).
const UNKNOWN_AUTHOR_NAME = 'Unknown user';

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
  author: { id: string; name: string };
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
  itinerary: { id: string; title: string } | null;
  comments: PostCommentItem[];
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
  itineraryId?: Types.ObjectId | null;
}

interface StoredComment {
  _id: Types.ObjectId;
  authorUserId: Types.ObjectId;
  body: string;
  createdAt: Date;
  editedAt: Date | null;
}

export interface PostItineraryView {
  id: string;
  slug: string;
  title: string;
  status: BlogPostStatus;
  itineraryId: string | null;
}

const itineraryNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Itinerary not found',
  });

const postNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Post not found',
  });

@Injectable()
export class BlogService {
  constructor(
    @InjectModel(BlogPost.name)
    private readonly postModel: Model<BlogPostDocument>,
    @InjectModel(Comment.name)
    private readonly commentModel: Model<CommentDocument>,
    private readonly usersService: UsersService,
    private readonly itinerariesService: ItinerariesService,
  ) {}

  // Public list: only PUBLISHED, not hidden posts by active authors, newest first, optional tag filter.
  // ACC-12: posts by deactivated authors are left out of both the page and the total.
  async listPublished(query: ListPostsQueryDto): Promise<Paginated<PostListItem>> {
    const { page, limit } = query;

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
          name: authors.get(authorId)?.name ?? UNKNOWN_AUTHOR_NAME,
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

  // Public post page: same visibility as the list; comments oldest first.
  async getPublished(id: string): Promise<PostDetail> {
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
        itineraryId: 1,
      })
      .lean<StoredPostDetail>()
      .exec();
    if (!post) throw postNotFound();

    const authorId = post.authorUserId.toString();
    const deactivatedIds = await this.usersService.findDeactivatedUserIds();
    if (deactivatedIds.some((deactivated) => deactivated.toString() === authorId)) {
      throw postNotFound();
    }

    // BLG-13: only a currently PUBLIC itinerary is shown, so readers never get a dead link.
    const itinerary = post.itineraryId
      ? await this.itinerariesService.findPublicSummary(post.itineraryId.toString())
      : null;

    const comments = await this.commentModel
      .find({
        postId: post._id,
        'moderation.isHidden': false,
        authorUserId: { $nin: deactivatedIds },
      })
      .sort({ createdAt: 1, _id: 1 })
      .select({ authorUserId: 1, body: 1, createdAt: 1, editedAt: 1 })
      .lean<StoredComment[]>()
      .exec();

    const authors = await this.usersService.findPublicAuthorsByIds([
      authorId,
      ...comments.map((comment) => comment.authorUserId.toString()),
    ]);
    const nameOf = (userId: string) =>
      authors.get(userId)?.name ?? UNKNOWN_AUTHOR_NAME;

    return {
      id: post._id.toString(),
      slug: post.slug,
      title: post.title,
      body: post.body,
      author: { id: authorId, name: nameOf(authorId) },
      publishedAt: post.publishedAt,
      tags: post.tags,
      images: post.images.map((image) => ({ url: image.url })),
      likeCount: post.likeCount,
      commentCount: post.commentCount,
      itinerary,
      comments: comments.map(
        (comment): PostCommentItem => ({
          id: comment._id.toString(),
          author: {
            id: comment.authorUserId.toString(),
            name: nameOf(comment.authorUserId.toString()),
          },
          body: comment.body,
          createdAt: comment.createdAt,
          editedAt: comment.editedAt,
        }),
      ),
    };
  }

  // BLG-13: the author attaches (or, with null, detaches) an itinerary. Drafts and published posts both work.
  // Someone else's post, an unknown id or an itinerary the caller cannot see all look like 404.
  async attachItinerary(
    postId: string,
    authorId: string,
    itineraryId: string | null,
  ): Promise<PostItineraryView> {
    if (!isValidObjectId(postId)) throw postNotFound();

    const owned = await this.postModel
      .exists({ _id: postId, authorUserId: authorId })
      .exec();
    if (!owned) throw postNotFound();

    if (itineraryId !== null) {
      const attachable = await this.itinerariesService.isAttachableBy(
        itineraryId,
        authorId,
      );
      if (!attachable) throw itineraryNotFound();
    }

    const post = await this.postModel
      .findOneAndUpdate(
        { _id: postId, authorUserId: authorId },
        { $set: { itineraryId } },
        { returnDocument: 'after' },
      )
      .select({ slug: 1, title: 1, status: 1, itineraryId: 1 })
      .lean<{
        _id: Types.ObjectId;
        slug: string;
        title: string;
        status: BlogPostStatus;
        itineraryId: Types.ObjectId | null;
      }>()
      .exec();
    if (!post) throw postNotFound();

    return {
      id: post._id.toString(),
      slug: post.slug,
      title: post.title,
      status: post.status,
      itineraryId: post.itineraryId?.toString() ?? null,
    };
  }
}
