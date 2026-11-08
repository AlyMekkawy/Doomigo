import { NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { AccountStatus } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { BlogService } from './blog.service';
import { ListPostsQueryDto } from './dto/list-posts-query.dto';
import { BlogPost } from './schemas/blog-post.schema';
import { Comment } from './schemas/comment.schema';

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

describe('BlogService', () => {
  let service: BlogService;
  let chain: ReturnType<typeof chainOf>;
  const model = { find: jest.fn(), findOne: jest.fn(), countDocuments: jest.fn() };
  const commentModel = { find: jest.fn() };
  const usersService = {
    findPublicAuthorsByIds: jest.fn(),
    findDeactivatedUserIds: jest.fn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    usersService.findPublicAuthorsByIds.mockResolvedValue(new Map());
    usersService.findDeactivatedUserIds.mockResolvedValue([]);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BlogService,
        { provide: getModelToken(BlogPost.name), useValue: model },
        { provide: getModelToken(Comment.name), useValue: commentModel },
        { provide: UsersService, useValue: usersService },
      ],
    }).compile();

    service = module.get<BlogService>(BlogService);
  });

  describe('listPublished', () => {
    const arrange = (posts: unknown[], total = posts.length) => {
      chain = chainOf(posts);
      model.find.mockReturnValue(chain);
      model.countDocuments.mockReturnValue({
        exec: jest.fn().mockResolvedValue(total),
      });
    };

    it('filters published, non-hidden posts newest first and uses the DTO limit', async () => {
      arrange([]);

      const result = await service.listPublished(query());

      expect(model.find).toHaveBeenCalledWith({
        status: 'PUBLISHED',
        'moderation.isHidden': false,
        authorUserId: { $nin: [] },
      });
      expect(chain.sort).toHaveBeenCalledWith({ publishedAt: -1, _id: -1 });
      expect(chain.skip).toHaveBeenCalledWith(0);
      expect(chain.limit).toHaveBeenCalledWith(10);
      expect(result).toEqual({ items: [], page: 1, limit: 10, total: 0 });
    });

    it('leaves deactivated authors out of the query and the total', async () => {
      arrange([]);
      usersService.findDeactivatedUserIds.mockResolvedValue([authorGone]);

      await service.listPublished(query());

      const expected = expect.objectContaining({
        authorUserId: { $nin: [authorGone] },
      });
      expect(model.find).toHaveBeenCalledWith(expected);
      expect(model.countDocuments).toHaveBeenCalledWith(expected);
    });

    it('adds the tag filter and computes skip from page and limit', async () => {
      arrange([], 0);

      await service.listPublished(query({ page: 3, limit: 5, tag: 'cairo' }));

      expect(model.find).toHaveBeenCalledWith(
        expect.objectContaining({ tags: 'cairo' }),
      );
      expect(chain.skip).toHaveBeenCalledWith(10);
      expect(chain.limit).toHaveBeenCalledWith(5);
    });

    it('maps author names and exposes no body', async () => {
      arrange(
        [
          stored(authorA, { images: [{ url: 'https://x/a.jpg' }] }),
          stored(authorMissing),
        ],
        2,
      );
      usersService.findPublicAuthorsByIds.mockResolvedValue(
        new Map([[authorA.toString(), { name: 'Jane', status: AccountStatus.ACTIVE }]]),
      );

      const { items } = await service.listPublished(query());

      expect(items.map((i) => i.author.name)).toEqual(['Jane', 'Unknown user']);
      expect(items[0].thumbnail).toBe('https://x/a.jpg');
      expect(items[1].thumbnail).toBeNull();
      expect(items[0]).not.toHaveProperty('body');
      expect(items[0]).not.toHaveProperty('moderation');
    });
  });

  describe('getPublished', () => {
    const post = () => stored(authorA, { body: 'the body', images: [{ url: 'https://x/a.jpg' }] });
    const commenter = new Types.ObjectId();
    const comment = (extra = {}) => ({
      _id: new Types.ObjectId(),
      authorUserId: commenter,
      body: 'nice',
      createdAt: new Date('2026-02-01'),
      editedAt: null,
      ...extra,
    });

    const arrange = (found: unknown, comments: unknown[] = []) => {
      model.findOne.mockReturnValue(chainOf(found));
      commentModel.find.mockReturnValue(chainOf(comments));
      usersService.findPublicAuthorsByIds.mockResolvedValue(
        new Map([
          [authorA.toString(), { name: 'Jane', status: AccountStatus.ACTIVE }],
          [commenter.toString(), { name: 'Sam', status: AccountStatus.ACTIVE }],
        ]),
      );
    };

    it('returns the post page with comments oldest first', async () => {
      const found = post();
      const c = comment();
      arrange(found, [c]);

      const result = await service.getPublished(found._id.toString());

      expect(model.findOne).toHaveBeenCalledWith({
        _id: found._id.toString(),
        status: 'PUBLISHED',
        'moderation.isHidden': false,
      });
      expect(commentModel.find).toHaveBeenCalledWith({
        postId: found._id,
        'moderation.isHidden': false,
        authorUserId: { $nin: [] },
      });
      expect(result).toMatchObject({
        id: found._id.toString(),
        body: 'the body',
        author: { id: authorA.toString(), name: 'Jane' },
        images: [{ url: 'https://x/a.jpg' }],
        comments: [
          {
            id: c._id.toString(),
            author: { id: commenter.toString(), name: 'Sam' },
            body: 'nice',
            editedAt: null,
          },
        ],
      });
    });

    it('throws NOT_FOUND for a malformed id without querying', async () => {
      await expect(service.getPublished('nope')).rejects.toBeInstanceOf(NotFoundException);
      expect(model.findOne).not.toHaveBeenCalled();
    });

    it('throws NOT_FOUND for an unknown, draft or hidden post', async () => {
      arrange(null);

      await expect(
        service.getPublished(new Types.ObjectId().toString()),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws NOT_FOUND when the author is deactivated', async () => {
      const found = post();
      arrange(found);
      usersService.findDeactivatedUserIds.mockResolvedValue([authorA]);

      await expect(
        service.getPublished(found._id.toString()),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
