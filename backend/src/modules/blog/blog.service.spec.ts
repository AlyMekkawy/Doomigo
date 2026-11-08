import { NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { AccountStatus } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { BlogPostStatus } from './blog.enums';
import { BlogService, buildSlug, resolvePublishedAt } from './blog.service';
import { ListPostsQueryDto } from './dto/list-posts-query.dto';
import { BlogPost } from './schemas/blog-post.schema';
import { Comment } from './schemas/comment.schema';
import { Like } from './schemas/like.schema';

const authorA = new Types.ObjectId();
const authorGone = new Types.ObjectId();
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

const query = (extra = {}) =>
  ({ page: 1, limit: 10, ...extra }) as ListPostsQueryDto;

const chainOf = (result: unknown) => ({
  sort: jest.fn().mockReturnThis(),
  skip: jest.fn().mockReturnThis(),
  limit: jest.fn().mockReturnThis(),
  select: jest.fn().mockReturnThis(),
  lean: jest.fn().mockReturnThis(),
  exec: jest.fn().mockResolvedValue(result),
});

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
    findOne: jest.fn(),
    countDocuments: jest.fn(),
    findOneAndUpdate: jest.fn(),
    deleteOne: jest.fn(),
  };
  const commentModel = {
    find: jest.fn(),
    countDocuments: jest.fn(),
    deleteMany: jest.fn(),
  };
  const likeModel = { deleteMany: jest.fn() };
  const usersService = {
    findPublicAuthorsByIds: jest.fn(),
    findDeactivatedUserIds: jest.fn(),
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
    usersService.findPublicAuthorsByIds.mockResolvedValue(new Map());
    usersService.findDeactivatedUserIds.mockResolvedValue([]);
    model.create.mockImplementation((input: Record<string, unknown>) =>
      Promise.resolve(fakeDoc(input)),
    );
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BlogService,
        { provide: getModelToken(BlogPost.name), useValue: model },
        { provide: getModelToken(Comment.name), useValue: commentModel },
        { provide: getModelToken(Like.name), useValue: likeModel },
        { provide: UsersService, useValue: usersService },
      ],
    }).compile();
    service = module.get(BlogService);
  });

  describe('update (BLG-04)', () => {
    const postId = new Types.ObjectId().toHexString();
    const arrangeCurrent = (current: unknown) => {
      for (const key of ['select', 'lean'] as const) {
        chain[key].mockReturnValue(chain);
      }
      chain.exec.mockResolvedValue(current);
      model.findOne.mockReturnValue(chain);
    };
    const arrangeUpdate = (doc: unknown) =>
      model.findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockResolvedValue(doc),
      });

    it('rejects a malformed id as not found', async () => {
      await expect(
        service.update(authorId, 'nope', { title: 'X' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(model.findOne).not.toHaveBeenCalled();
    });

    it("reports another user's post as not found", async () => {
      arrangeCurrent(null);

      await expect(
        service.update(authorId, postId, { title: 'X' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(model.findOne.mock.calls[0][0]).toMatchObject({
        _id: postId,
        authorUserId: new Types.ObjectId(authorId),
      });
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('updates only the fields sent', async () => {
      arrangeCurrent({ status: BlogPostStatus.DRAFT, publishedAt: null });
      arrangeUpdate(
        fakeDoc({
          authorUserId: new Types.ObjectId(authorId),
          title: 'New',
        }),
      );

      const view = await service.update(authorId, postId, { title: 'New' });

      expect(model.findOneAndUpdate.mock.calls[0][1]).toEqual({
        $set: { title: 'New' },
      });
      expect(view.title).toBe('New');
    });

    it('sets publishedAt on the first publish', async () => {
      arrangeCurrent({ status: BlogPostStatus.DRAFT, publishedAt: null });
      arrangeUpdate(fakeDoc({ authorUserId: new Types.ObjectId(authorId) }));

      await service.update(authorId, postId, {
        status: BlogPostStatus.PUBLISHED,
      });

      const set = model.findOneAndUpdate.mock.calls[0][1].$set;
      expect(set.status).toBe(BlogPostStatus.PUBLISHED);
      expect(set.publishedAt).toBeInstanceOf(Date);
    });

    it('keeps the original publishedAt when republished', async () => {
      const first = new Date('2026-01-01');
      arrangeCurrent({ status: BlogPostStatus.DRAFT, publishedAt: first });
      arrangeUpdate(fakeDoc({ authorUserId: new Types.ObjectId(authorId) }));

      await service.update(authorId, postId, {
        status: BlogPostStatus.PUBLISHED,
      });

      expect(model.findOneAndUpdate.mock.calls[0][1].$set.publishedAt).toBe(
        first,
      );
    });
  });

  describe('remove (BLG-04)', () => {
    const postId = new Types.ObjectId().toHexString();

    it('deletes the own post with its comments and likes', async () => {
      model.deleteOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ deletedCount: 1 }),
      });
      commentModel.deleteMany.mockReturnValue({
        exec: jest.fn().mockResolvedValue({}),
      });
      likeModel.deleteMany.mockReturnValue({
        exec: jest.fn().mockResolvedValue({}),
      });

      await service.remove(authorId, postId);

      expect(model.deleteOne).toHaveBeenCalledWith({
        _id: postId,
        authorUserId: new Types.ObjectId(authorId),
      });
      const cascade = { postId: new Types.ObjectId(postId) };
      expect(commentModel.deleteMany).toHaveBeenCalledWith(cascade);
      expect(likeModel.deleteMany).toHaveBeenCalledWith(cascade);
    });

    it("reports another user's post as not found and deletes nothing else", async () => {
      model.deleteOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ deletedCount: 0 }),
      });

      await expect(service.remove(authorId, postId)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(commentModel.deleteMany).not.toHaveBeenCalled();
      expect(likeModel.deleteMany).not.toHaveBeenCalled();
    });

    it('rejects a malformed id as not found', async () => {
      await expect(service.remove(authorId, 'nope')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(model.deleteOne).not.toHaveBeenCalled();
    });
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

  describe('listPublished (BLG-02)', () => {
    let pubChain: ReturnType<typeof chainOf>;
    const arrangePublished = (posts: unknown[], total = posts.length) => {
      pubChain = chainOf(posts);
      model.find.mockReturnValue(pubChain);
      model.countDocuments.mockReturnValue({
        exec: jest.fn().mockResolvedValue(total),
      });
    };

    it('filters published, non-hidden posts newest first with the shared page size', async () => {
      arrangePublished([]);

      const result = await service.listPublished(query());

      expect(model.find).toHaveBeenCalledWith({
        status: 'PUBLISHED',
        'moderation.isHidden': false,
        authorUserId: { $nin: [] },
      });
      expect(pubChain.sort).toHaveBeenCalledWith({ publishedAt: -1, _id: -1 });
      expect(pubChain.skip).toHaveBeenCalledWith(0);
      expect(pubChain.limit).toHaveBeenCalledWith(10);
      expect(result).toEqual({ items: [], page: 1, limit: 10, total: 0 });
    });

    it('leaves deactivated authors out of the query and the total (ACC-12)', async () => {
      arrangePublished([]);
      usersService.findDeactivatedUserIds.mockResolvedValue([authorGone]);

      await service.listPublished(query());

      const expected = expect.objectContaining({
        authorUserId: { $nin: [authorGone] },
      });
      expect(model.find).toHaveBeenCalledWith(expected);
      expect(model.countDocuments).toHaveBeenCalledWith(expected);
    });

    it('adds the tag filter and computes skip from page and limit', async () => {
      arrangePublished([], 0);

      await service.listPublished(query({ page: 3, limit: 5, tag: 'cairo' }));

      expect(model.find).toHaveBeenCalledWith(
        expect.objectContaining({ tags: 'cairo' }),
      );
      expect(pubChain.skip).toHaveBeenCalledWith(10);
      expect(pubChain.limit).toHaveBeenCalledWith(5);
    });

    it('maps author names and exposes no body', async () => {
      arrangePublished(
        [
          stored(authorA, { images: [{ url: 'https://x/a.jpg' }] }),
          stored(authorMissing),
        ],
        2,
      );
      usersService.findPublicAuthorsByIds.mockResolvedValue(
        new Map([
          [authorA.toString(), { name: 'Jane', status: AccountStatus.ACTIVE }],
        ]),
      );

      const { items } = await service.listPublished(query());

      expect(items.map((i) => i.author.name)).toEqual(['Jane', 'Deleted user']);
      expect(items[0].thumbnail).toBe('https://x/a.jpg');
      expect(items[1].thumbnail).toBeNull();
      expect(items[0]).not.toHaveProperty('body');
      expect(items[0]).not.toHaveProperty('moderation');
    });
  });

  describe('getPublished (BLG-02)', () => {
    const post = () =>
      stored(authorA, {
        body: 'the body',
        images: [{ url: 'https://x/a.jpg' }],
      });
    const commenter = new Types.ObjectId();
    const goneCommenter = new Types.ObjectId();
    const comment = (extra = {}) => ({
      _id: new Types.ObjectId(),
      authorUserId: commenter,
      body: 'nice',
      createdAt: new Date('2026-02-01'),
      editedAt: null,
      ...extra,
    });

    let commentChain: ReturnType<typeof chainOf>;
    const arrangePage = (
      found: unknown,
      comments: unknown[] = [],
      total = comments.length,
    ) => {
      model.findOne.mockReturnValue(chainOf(found));
      commentChain = chainOf(comments);
      commentModel.find.mockReturnValue(commentChain);
      commentModel.countDocuments.mockReturnValue({
        exec: jest.fn().mockResolvedValue(total),
      });
      usersService.findPublicAuthorsByIds.mockResolvedValue(
        new Map([
          [authorA.toString(), { name: 'Jane', status: AccountStatus.ACTIVE }],
          [commenter.toString(), { name: 'Sam', status: AccountStatus.ACTIVE }],
          [
            goneCommenter.toString(),
            { name: 'Gone', status: AccountStatus.DEACTIVATED },
          ],
        ]),
      );
    };

    it('returns the post page with the first page of comments, oldest first', async () => {
      const found = post();
      const c = comment();
      arrangePage(found, [c]);

      const result = await service.getPublished(found._id.toString(), {
        page: 1,
        limit: 10,
      });

      expect(model.findOne).toHaveBeenCalledWith({
        _id: found._id.toString(),
        status: 'PUBLISHED',
        'moderation.isHidden': false,
      });
      expect(commentModel.find).toHaveBeenCalledWith({
        postId: found._id,
        'moderation.isHidden': false,
      });
      expect(commentChain.sort).toHaveBeenCalledWith({ createdAt: 1, _id: 1 });
      expect(result).toMatchObject({
        id: found._id.toString(),
        body: 'the body',
        author: { id: authorA.toString(), name: 'Jane' },
        images: [{ url: 'https://x/a.jpg' }],
        comments: {
          items: [
            {
              id: c._id.toString(),
              author: { id: commenter.toString(), name: 'Sam' },
              body: 'nice',
              editedAt: null,
            },
          ],
          page: 1,
          limit: 10,
          total: 1,
        },
      });
    });

    it('paginates comments (GEN-05)', async () => {
      const found = post();
      arrangePage(found, [comment()], 12);

      const result = await service.getPublished(found._id.toString(), {
        page: 2,
        limit: 5,
      });

      expect(commentChain.skip).toHaveBeenCalledWith(5);
      expect(commentChain.limit).toHaveBeenCalledWith(5);
      expect(commentModel.countDocuments).toHaveBeenCalledWith({
        postId: found._id,
        'moderation.isHidden': false,
      });
      expect(result.comments).toMatchObject({ page: 2, limit: 5, total: 12 });
    });

    it('shows a deactivated or missing commenter as Deleted user with no id (ACC-12)', async () => {
      const found = post();
      arrangePage(found, [
        comment({ authorUserId: goneCommenter }),
        comment({ authorUserId: authorMissing }),
      ]);

      const result = await service.getPublished(found._id.toString(), {
        page: 1,
        limit: 10,
      });

      expect(result.comments.items.map((c) => c.author)).toEqual([
        { id: null, name: 'Deleted user' },
        { id: null, name: 'Deleted user' },
      ]);
    });

    it('throws NOT_FOUND for a malformed id without querying', async () => {
      await expect(
        service.getPublished('nope', { page: 1, limit: 10 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(model.findOne).not.toHaveBeenCalled();
    });

    it('throws NOT_FOUND for an unknown, draft or hidden post', async () => {
      arrangePage(null);

      await expect(
        service.getPublished(new Types.ObjectId().toString(), {
          page: 1,
          limit: 10,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws NOT_FOUND when the post author is deactivated (ACC-12)', async () => {
      const found = post();
      arrangePage(found);
      usersService.findPublicAuthorsByIds.mockResolvedValue(
        new Map([
          [
            authorA.toString(),
            { name: 'Jane', status: AccountStatus.DEACTIVATED },
          ],
        ]),
      );

      await expect(
        service.getPublished(found._id.toString(), { page: 1, limit: 10 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(commentModel.find).not.toHaveBeenCalled();
    });
  });
});
