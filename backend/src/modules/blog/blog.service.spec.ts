import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { AccountStatus } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { DEACTIVATED_AUTHOR_NAME, BlogService } from './blog.service';
import { ListPostsQueryDto } from './dto/list-posts-query.dto';
import { BlogPost } from './schemas/blog-post.schema';

const authorA = new Types.ObjectId();
const authorB = new Types.ObjectId();
const authorMissing = new Types.ObjectId();

const stored = (authorUserId: Types.ObjectId, extra = {}) => ({
  _id: new Types.ObjectId(),
  authorUserId,
  slug: 's',
  title: 'T',
  publishedAt: new Date('2026-01-01'),
  tags: ['cairo'],
  images: [],
  likeCount: 1,
  commentCount: 2,
  ...extra,
});

describe('BlogService.listPublished', () => {
  let service: BlogService;
  let chain: Record<string, jest.Mock>;
  const model = { find: jest.fn(), countDocuments: jest.fn() };
  const usersService = { findPublicAuthorsByIds: jest.fn() };

  const arrange = (posts: unknown[], total = posts.length) => {
    chain = {
      sort: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(posts),
    };
    model.find.mockReturnValue(chain);
    model.countDocuments.mockReturnValue({
      exec: jest.fn().mockResolvedValue(total),
    });
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    usersService.findPublicAuthorsByIds.mockResolvedValue(new Map());
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BlogService,
        { provide: getModelToken(BlogPost.name), useValue: model },
        { provide: UsersService, useValue: usersService },
      ],
    }).compile();

    service = module.get<BlogService>(BlogService);
  });

  it('filters published, non-hidden posts newest first with defaults', async () => {
    arrange([]);

    const result = await service.listPublished({} as ListPostsQueryDto);

    expect(model.find).toHaveBeenCalledWith({
      status: 'PUBLISHED',
      'moderation.isHidden': false,
    });
    expect(chain.sort).toHaveBeenCalledWith({ publishedAt: -1, _id: -1 });
    expect(chain.skip).toHaveBeenCalledWith(0);
    expect(chain.limit).toHaveBeenCalledWith(20);
    expect(result).toEqual({ items: [], page: 1, limit: 20, total: 0 });
  });

  it('adds the tag filter and computes skip from page and limit', async () => {
    arrange([], 0);

    await service.listPublished({ page: 3, limit: 5, tag: 'cairo' } as ListPostsQueryDto);

    expect(model.find).toHaveBeenCalledWith(
      expect.objectContaining({ tags: 'cairo' }),
    );
    expect(chain.skip).toHaveBeenCalledWith(10);
    expect(chain.limit).toHaveBeenCalledWith(5);
  });

  it('maps author names, hides deactivated and missing authors, and exposes no body', async () => {
    arrange(
      [
        stored(authorA, { images: [{ url: 'https://x/a.jpg' }] }),
        stored(authorB),
        stored(authorMissing),
      ],
      3,
    );
    usersService.findPublicAuthorsByIds.mockResolvedValue(
      new Map([
        [authorA.toString(), { name: 'Jane', status: AccountStatus.ACTIVE }],
        [authorB.toString(), { name: 'Gone', status: AccountStatus.DEACTIVATED }],
      ]),
    );

    const { items } = await service.listPublished({} as ListPostsQueryDto);

    expect(items.map((i) => i.author.name)).toEqual([
      'Jane',
      DEACTIVATED_AUTHOR_NAME,
      DEACTIVATED_AUTHOR_NAME,
    ]);
    expect(items[0].thumbnail).toBe('https://x/a.jpg');
    expect(items[1].thumbnail).toBeNull();
    expect(items[0]).not.toHaveProperty('body');
    expect(items[0]).not.toHaveProperty('moderation');
  });
});
