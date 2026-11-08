import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import type {
  Paginated,
  PaginationQueryDto,
} from '../../common/dto/pagination-query.dto';
import { DEFAULT_PAGE_LIMIT } from '../../config/business.constants';
import { BlogPostStatus } from './blog.enums';
import { BlogPost, BlogPostDocument } from './schemas/blog-post.schema';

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
}
