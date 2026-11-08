import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';

import { BlogPostStatus } from './blog.enums';
import { BlogService } from './blog.service';
import { BlogPost } from './schemas/blog-post.schema';

describe('BlogService.listMine', () => {
  let service: BlogService;
  const userId = new Types.ObjectId().toString();
  const chain = {
    sort: jest.fn(),
    skip: jest.fn(),
    limit: jest.fn(),
    select: jest.fn(),
    lean: jest.fn(),
    exec: jest.fn(),
  };
  const model = { find: jest.fn(), countDocuments: jest.fn() };

  const arrange = (posts: unknown[], total: number) => {
    for (const key of ['sort', 'skip', 'limit', 'select', 'lean'] as const) {
      chain[key].mockReturnValue(chain);
    }
    chain.exec.mockResolvedValue(posts);
    model.find.mockReturnValue(chain);
    model.countDocuments.mockReturnValue({
      exec: jest.fn().mockResolvedValue(total),
    });
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        BlogService,
        { provide: getModelToken(BlogPost.name), useValue: model },
      ],
    }).compile();
    service = module.get(BlogService);
  });

  it('filters by author only (drafts included), newest first, and paginates', async () => {
    arrange([], 0);

    await service.listMine(userId, { page: 3, limit: 5 });

    const filter = model.find.mock.calls[0][0];
    expect(filter.authorUserId.toString()).toBe(userId);
    expect(filter.status).toBeUndefined();
    expect(filter['moderation.isHidden']).toBeUndefined();
    expect(chain.sort).toHaveBeenCalledWith({ createdAt: -1, _id: -1 });
    expect(chain.skip).toHaveBeenCalledWith(10);
    expect(chain.limit).toHaveBeenCalledWith(5);
  });

  it('maps drafts and published posts with counts', async () => {
    const draftId = new Types.ObjectId();
    const pubId = new Types.ObjectId();
    const createdAt = new Date('2026-01-01');
    const publishedAt = new Date('2026-01-02');
    arrange(
      [
        {
          _id: draftId,
          slug: 'd',
          title: 'Draft',
          status: BlogPostStatus.DRAFT,
          createdAt,
          likeCount: 0,
          commentCount: 0,
        },
        {
          _id: pubId,
          slug: 'p',
          title: 'Pub',
          status: BlogPostStatus.PUBLISHED,
          publishedAt,
          createdAt,
          likeCount: 4,
          commentCount: 2,
        },
      ],
      2,
    );

    const result = await service.listMine(userId, { page: 1, limit: 20 });

    expect(result).toEqual({
      items: [
        {
          id: draftId.toString(),
          slug: 'd',
          title: 'Draft',
          status: BlogPostStatus.DRAFT,
          publishedAt: null,
          createdAt,
          likeCount: 0,
          commentCount: 0,
        },
        {
          id: pubId.toString(),
          slug: 'p',
          title: 'Pub',
          status: BlogPostStatus.PUBLISHED,
          publishedAt,
          createdAt,
          likeCount: 4,
          commentCount: 2,
        },
      ],
      page: 1,
      limit: 20,
      total: 2,
    });
  });
});
