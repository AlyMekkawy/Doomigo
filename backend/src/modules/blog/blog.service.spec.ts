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
  images: [],
  ...input,
});

describe('BlogService', () => {
  let service: BlogService;
  const model = { create: jest.fn() };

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

    service = module.get<BlogService>(BlogService);
  });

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
    expect(resolvePublishedAt(first, BlogPostStatus.PUBLISHED, now)).toBe(first);
    expect(resolvePublishedAt(first, BlogPostStatus.DRAFT, now)).toBe(first);
  });
});
