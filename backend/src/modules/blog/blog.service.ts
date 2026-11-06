import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter, Types } from 'mongoose';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { AccountStatus } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { BlogPostStatus } from './blog.enums';
import type { ListPostsQueryDto } from './dto/list-posts-query.dto';
import { BlogPost, BlogPostDocument } from './schemas/blog-post.schema';

export const DEACTIVATED_AUTHOR_NAME = 'Deactivated user';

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

@Injectable()
export class BlogService {
  constructor(
    @InjectModel(BlogPost.name)
    private readonly postModel: Model<BlogPostDocument>,
    private readonly usersService: UsersService,
  ) {}

  // Public list: only PUBLISHED and not hidden posts, newest first, optional tag filter.
  async listPublished(query: ListPostsQueryDto): Promise<Paginated<PostListItem>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const filter: QueryFilter<BlogPost> = {
      status: BlogPostStatus.PUBLISHED,
      'moderation.isHidden': false,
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
      const author = authors.get(authorId);
      const visible = author && author.status !== AccountStatus.DEACTIVATED;
      return {
        id: post._id.toString(),
        slug: post.slug,
        title: post.title,
        author: {
          id: authorId,
          name: visible ? author.name : DEACTIVATED_AUTHOR_NAME,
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
}
