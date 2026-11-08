import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { BlogPostStatus } from './blog.enums';
import { BlogService, buildSlug, resolvePublishedAt } from './blog.service';
import { BlogPost } from './schemas/blog-post.schema';

const authorId = new Types.ObjectId().toHexString();

const fakeDoc = (input: Record<string, unknown>) => ({
  id: 'p1',
  likeCount: 0,
  commentCount: 0,
  tags: [],
  ...input,
});

describe('BlogService', () => {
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
  const model = {
    create: jest.fn(),
    find: jest.fn(),
    countDocuments: jest.fn(),
  };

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
    model.create.mockImplementation((input: Record<string, unknown>) =>
      Promise.resolve(fakeDoc(input)),
    );
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BlogService,
        { provide: getModelToken(BlogPost.name), useValue: model },
      ],
    }).compile();
    service = module.get(BlogService);
  });

  describe('create (BLG-01)', () => {
    it('defaults to a draft without publishedAt', async () => {
      const view = await service.create(authorId, { title: 'Hi', body: 'B' });

      expect(view.status).toBe(BlogPostStatus.DRAFT);
      expect(view.publishedAt).toBeNull();
      expect(view.authorUserId).toBe(authorId);
    });

    it('sets publishedAt when published', async () => {
      const view = await service.create(authorId, {
        title: 'Hi',
        body: 'B',
        status: BlogPostStatus.PUBLISHED,
      });

      expect(view.status).toBe(BlogPostStatus.PUBLISHED);
      expect(view.publishedAt).toBeInstanceOf(Date);
    });

    it('retries on a slug collision', async () => {
      model.create
        .mockRejectedValueOnce({ code: 11000, keyPattern: { slug: 1 } })
        .mockImplementation((input: Record<string, unknown>) =>
          Promise.resolve(fakeDoc(input)),
        );

      await service.create(authorId, { title: 'Hi', body: 'B' });

      expect(model.create).toHaveBeenCalledTimes(2);
    });

    it('gives up after repeated slug collisions', async () => {
      model.create.mockRejectedValue({ code: 11000, keyPattern: { slug: 1 } });

      await expect(
        service.create(authorId, { title: 'Hi', body: 'B' }),
      ).rejects.toMatchObject({ code: 11000 });
      expect(model.create).toHaveBeenCalledTimes(5);
    });

    it('rethrows other errors', async () => {
      model.create.mockRejectedValue(new Error('boom'));

      await expect(
        service.create(authorId, { title: 'Hi', body: 'B' }),
      ).rejects.toThrow('boom');
    });

    it('builds a url-safe slug', () => {
      expect(buildSlug('Héllo, World!')).toMatch(/^hello-world-[0-9a-f]{8}$/);
      expect(buildSlug('???')).toMatch(/^post-[0-9a-f]{8}$/);
    });

    it('keeps the first publish date and only sets it on publish', () => {
      const first = new Date('2026-01-01');
      const now = new Date('2026-02-01');

      expect(resolvePublishedAt(null, BlogPostStatus.DRAFT, now)).toBeNull();
      expect(resolvePublishedAt(null, BlogPostStatus.PUBLISHED, now)).toBe(now);
      expect(resolvePublishedAt(first, BlogPostStatus.PUBLISHED, now)).toBe(
        first,
      );
      expect(resolvePublishedAt(first, BlogPostStatus.DRAFT, now)).toBe(first);
    });
  });

  describe('listMine (BLG-03)', () => {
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
});
