import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { Role } from '../../common/enums/shared.enums';
import { StorageService } from '../../common/media/storage.service';
import { Visibility } from '../itineraries/itineraries.enums';
import { ItinerariesService } from '../itineraries/itineraries.service';
import { AccountStatus } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { BlogPostStatus } from './blog.enums';
import {
  BlogService,
  buildSlug,
  charactersOf,
  excerptOf,
  resolvePublishedAt,
} from './blog.service';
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
    updateOne: jest.fn(),
    findById: jest.fn(),
    findOneAndUpdate: jest.fn(),
    findOneAndDelete: jest.fn(),
    countDocuments: jest.fn(),
    aggregate: jest.fn(),
  };
  const commentModel = {
    find: jest.fn(),
    countDocuments: jest.fn(),
    create: jest.fn(),
    deleteMany: jest.fn(),
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
    deleteOne: jest.fn(),
  };
  const likeModel = {
    create: jest.fn(),
    deleteOne: jest.fn(),
    deleteMany: jest.fn(),
    exists: jest.fn(),
  };
  const storageService = { delete: jest.fn() };
  const session = {
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    abortTransaction: jest.fn(),
    inTransaction: jest.fn(),
    endSession: jest.fn(),
  };
  const connection = { startSession: jest.fn() };
  const usersService = {
    findPublicAuthorsByIds: jest.fn(),
    findDeactivatedUserIds: jest.fn(),
    findIdsByName: jest.fn(),
  };
  const itinerariesService = { findLinkSummary: jest.fn() };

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
    itinerariesService.findLinkSummary.mockResolvedValue(null);
    model.create.mockImplementation((input: Record<string, unknown>) =>
      Promise.resolve(fakeDoc(input)),
    );
    connection.startSession.mockResolvedValue(session);
    session.inTransaction.mockReturnValue(true);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BlogService,
        { provide: getModelToken(BlogPost.name), useValue: model },
        { provide: getModelToken(Comment.name), useValue: commentModel },
        { provide: getModelToken(Like.name), useValue: likeModel },
        { provide: UsersService, useValue: usersService },
        { provide: StorageService, useValue: storageService },
        { provide: getConnectionToken(), useValue: connection },
        { provide: ItinerariesService, useValue: itinerariesService },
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
            moderation: { isHidden: true },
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
            isHidden: false,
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
            // GEN-10: hidden by moderation, so the author can see why it isn't public.
            isHidden: true,
          },
        ],
        page: 1,
        limit: 20,
        total: 2,
      });
    });
  });

  describe('listPublished (BLG-02, BLG-09)', () => {
    // The list is one aggregation: $match, the interaction score, $sort, then a $facet with
    // the page and the total (counted on the same $match, so both use one filter).
    const arrangePublished = (posts: unknown[], total = posts.length) => {
      model.aggregate.mockReturnValue({
        exec: jest
          .fn()
          .mockResolvedValue([
            { items: posts, total: total ? [{ count: total }] : [] },
          ]),
      });
    };
    type Stage = Record<string, unknown>;
    const pipeline = () => model.aggregate.mock.calls[0][0] as Stage[];
    const stage = (name: string) =>
      pipeline().find((s) => name in s)?.[name] as Record<string, unknown>;
    const pageStages = () =>
      (stage('$facet') as { items: Stage[] }).items.slice(0, 2);

    it('filters published, non-hidden posts newest first with the shared page size', async () => {
      arrangePublished([]);

      const result = await service.listPublished(query());

      expect(stage('$match')).toEqual({
        status: 'PUBLISHED',
        'moderation.isHidden': false,
        authorUserId: { $nin: [] },
      });
      expect(stage('$sort')).toEqual({ publishedAt: -1, _id: -1 });
      expect(pageStages()).toEqual([{ $skip: 0 }, { $limit: 10 }]);
      expect(result).toEqual({ items: [], page: 1, limit: 10, total: 0 });
      expect(usersService.findIdsByName).not.toHaveBeenCalled();
    });

    it('leaves deactivated authors out of the query and the total (ACC-12)', async () => {
      arrangePublished([]);
      usersService.findDeactivatedUserIds.mockResolvedValue([authorGone]);

      await service.listPublished(query());

      expect(stage('$match')).toMatchObject({
        authorUserId: { $nin: [authorGone] },
      });
      // The total is counted after the same $match.
      expect(stage('$facet')).toMatchObject({ total: [{ $count: 'count' }] });
    });

    it('adds the tag filter and computes skip from page and limit', async () => {
      arrangePublished([], 0);

      await service.listPublished(query({ page: 3, limit: 5, tag: 'cairo' }));

      expect(stage('$match')).toMatchObject({ tags: 'cairo' });
      expect(pageStages()).toEqual([{ $skip: 10 }, { $limit: 5 }]);
    });

    it('BLG-09: a keyword matches the title, a tag or the author name (never the body), literally', async () => {
      arrangePublished([]);
      usersService.findDeactivatedUserIds.mockResolvedValue([authorGone]);
      usersService.findIdsByName.mockResolvedValue([authorA]);

      await service.listPublished(query({ q: 'a.b (c)', tag: 'cairo' }));

      const keyword = { $regex: 'a\\.b \\(c\\)', $options: 'i' };
      expect(usersService.findIdsByName).toHaveBeenCalledWith('a.b (c)');
      expect(stage('$match')).toEqual({
        status: 'PUBLISHED',
        'moderation.isHidden': false,
        authorUserId: { $nin: [authorGone] },
        tags: 'cairo',
        $or: [
          { title: keyword },
          { tags: keyword },
          { authorUserId: { $in: [authorA] } },
        ],
      });
    });

    it('BLG-09: search results are ordered by likes + comments, newest first on a tie', async () => {
      arrangePublished([]);
      usersService.findIdsByName.mockResolvedValue([]);

      await service.listPublished(query({ q: 'cairo' }));

      expect(stage('$addFields')).toEqual({
        interactionScore: { $add: ['$likeCount', '$commentCount'] },
      });
      expect(stage('$sort')).toEqual({
        interactionScore: -1,
        publishedAt: -1,
        _id: -1,
      });
    });

    it('maps author names and exposes an excerpt, never the body', async () => {
      arrangePublished(
        [
          stored(authorA, {
            images: [{ url: 'https://x/a.jpg' }],
            excerptSource: 'Hello\n\n  world',
          }),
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
      expect(items.map((i) => i.excerpt)).toEqual(['Hello world', '']);
      expect(items[0]).not.toHaveProperty('body');
      expect(items[0]).not.toHaveProperty('excerptSource');
      expect(items[0]).not.toHaveProperty('moderation');
      // Only the start of the body leaves the database.
      expect((stage('$facet') as { items: Stage[] }).items[2]).toMatchObject({
        $project: {
          excerptSource: { $substrCP: ['$body', 0, 800] },
          bodyContinues: { $gt: [{ $strLenCP: '$body' }, 800] },
        },
      });
    });
  });

  describe('excerptOf (BLG-09)', () => {
    it('keeps a short body whole, with its whitespace collapsed', () => {
      expect(excerptOf('  A short\n\tbody.  ')).toBe('A short body.');
      expect(excerptOf('')).toBe('');
    });

    it('cuts a long body at a word, within 200 characters, with an ellipsis', () => {
      const body = 'word '.repeat(100);
      const excerpt = excerptOf(body);

      expect(excerpt.endsWith('word…')).toBe(true);
      expect(charactersOf(excerpt).length).toBeLessThanOrEqual(201);
      expect(excerpt).not.toMatch(/\s…$/);
    });

    it('cuts one very long word at 200 characters, and never splits an emoji, even a multi-part one', () => {
      expect(excerptOf('x'.repeat(300))).toBe(`${'x'.repeat(200)}…`);
      const family = '👨‍👩‍👧'; // one character, five code points
      const emoji = excerptOf(family.repeat(250));
      expect(charactersOf(emoji)).toHaveLength(201);
      expect(emoji).toBe(`${family.repeat(200)}…`);
    });

    it('a body that goes on past the part read always ends with "…", even when that part is short', () => {
      // 800 code points of whitespace collapse to almost nothing; the body still goes on.
      expect(excerptOf(`Start${' '.repeat(795)}`, true)).toBe('Start…');
      // The read stopped inside a multi-part emoji: that partial character is dropped.
      const partial = 'Hi 👨‍👩'; // a family cut after its second person
      expect(excerptOf(partial, true)).toBe('Hi…');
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

      expect(model.findOne).toHaveBeenCalledWith(
        {
          _id: found._id.toString(),
          status: 'PUBLISHED',
          'moderation.isHidden': false,
        },
        expect.objectContaining({ authorUserId: 1, likeCount: 1 }),
        { session: undefined },
      );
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

    describe('likedByMe (BLG-06)', () => {
      const viewerId = new Types.ObjectId();
      const viewer = { id: viewerId.toString(), role: Role.TRAVELER };
      const arrangeLike = (like: unknown) =>
        likeModel.exists.mockReturnValue({
          exec: jest.fn().mockResolvedValue(like),
        });

      it('is false for a guest, without looking up a like', async () => {
        const found = post();
        arrangePage(found);

        const result = await service.getPublished(found._id.toString(), {
          page: 1,
          limit: 10,
        });

        expect(result.likedByMe).toBe(false);
        expect(likeModel.exists).not.toHaveBeenCalled();
      });

      it("is true when the viewer's like exists", async () => {
        const found = post();
        arrangePage(found);
        arrangeLike({ _id: new Types.ObjectId() });

        const result = await service.getPublished(
          found._id.toString(),
          { page: 1, limit: 10 },
          viewer,
        );

        expect(likeModel.exists).toHaveBeenCalledWith({
          postId: found._id,
          userId: viewerId,
        });
        expect(result.likedByMe).toBe(true);
      });

      it('is false when the viewer has not liked the post', async () => {
        const found = post();
        arrangePage(found);
        arrangeLike(null);

        const result = await service.getPublished(
          found._id.toString(),
          { page: 1, limit: 10 },
          viewer,
        );

        expect(result.likedByMe).toBe(false);
      });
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

    describe('linked itinerary (BLG-13)', () => {
      const itineraryId = new Types.ObjectId();
      const itineraryOwner = new Types.ObjectId();
      const linkedPost = () => ({ ...post(), itineraryId });
      const arrangeLinked = (
        visibility: Visibility | null,
        ownerStatus: AccountStatus | null = AccountStatus.ACTIVE,
      ) => {
        const found = linkedPost();
        arrangePage(found);
        itinerariesService.findLinkSummary.mockResolvedValue(
          visibility && {
            id: itineraryId.toString(),
            ownerUserId: itineraryOwner.toString(),
            title: 'Nile trip',
            visibility,
          },
        );
        const users = new Map([
          [authorA.toString(), { name: 'Jane', status: AccountStatus.ACTIVE }],
        ]);
        if (ownerStatus) {
          users.set(itineraryOwner.toString(), {
            name: 'Owner',
            status: ownerStatus,
          });
        }
        usersService.findPublicAuthorsByIds.mockResolvedValue(users);
        return found;
      };
      const open = (found: { _id: Types.ObjectId }) =>
        service.getPublished(found._id.toString(), { page: 1, limit: 10 });

      it('is null without a lookup when no itinerary is linked', async () => {
        const found = post();
        arrangePage(found);

        const result = await open(found);

        expect(result.itinerary).toBeNull();
        expect(itinerariesService.findLinkSummary).not.toHaveBeenCalled();
      });

      it('shows { id, title } for a PUBLIC itinerary of an active owner, in the same user lookup as commenters', async () => {
        const found = arrangeLinked(Visibility.PUBLIC);

        const result = await open(found);

        expect(itinerariesService.findLinkSummary).toHaveBeenCalledWith(
          itineraryId.toString(),
        );
        expect(result.itinerary).toEqual({
          id: itineraryId.toString(),
          title: 'Nile trip',
        });
        // 1st call: the post author; 2nd call: commenters plus the itinerary owner.
        expect(usersService.findPublicAuthorsByIds).toHaveBeenCalledTimes(2);
        expect(usersService.findPublicAuthorsByIds).toHaveBeenLastCalledWith([
          itineraryOwner.toString(),
        ]);
      });

      it('is null once the itinerary is PRIVATE (ITN-20)', async () => {
        const result = await open(arrangeLinked(Visibility.PRIVATE));
        expect(result.itinerary).toBeNull();
      });

      it('is null when the itinerary owner is deactivated (ACC-12)', async () => {
        const result = await open(
          arrangeLinked(Visibility.PUBLIC, AccountStatus.DEACTIVATED),
        );
        expect(result.itinerary).toBeNull();
      });

      it('stays visible when the itinerary owner is only suspended (ACC-16)', async () => {
        const result = await open(
          arrangeLinked(Visibility.PUBLIC, AccountStatus.SUSPENDED),
        );
        expect(result.itinerary).toEqual({
          id: itineraryId.toString(),
          title: 'Nile trip',
        });
      });

      it('is null when the owner account is missing or the itinerary was deleted', async () => {
        expect(
          (await open(arrangeLinked(Visibility.PUBLIC, null))).itinerary,
        ).toBeNull();
        expect((await open(arrangeLinked(null))).itinerary).toBeNull();
      });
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

  describe('addComment (BLG-05)', () => {
    const postId = new Types.ObjectId();
    const commenterId = new Types.ObjectId().toString();
    const createdAt = new Date('2026-03-01');
    const commentId = new Types.ObjectId();

    const arrangeComment = (
      found: unknown,
      authorStatus = AccountStatus.ACTIVE,
      matchedCount = 1,
    ) => {
      model.findOne.mockReturnValue(chainOf(found));
      model.updateOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ matchedCount }),
      });
      usersService.findPublicAuthorsByIds.mockResolvedValue(
        new Map([
          [authorA.toString(), { name: 'Jane', status: authorStatus }],
          [commenterId, { name: 'Sam', status: AccountStatus.ACTIVE }],
        ]),
      );
      commentModel.create.mockImplementation(
        (docs: Record<string, unknown>[]) =>
          Promise.resolve(
            docs.map((doc) => ({
              ...doc,
              id: commentId.toString(),
              createdAt,
              editedAt: null,
            })),
          ),
      );
    };

    it('increments commentCount and inserts the comment in one transaction', async () => {
      arrangeComment({ _id: postId, authorUserId: authorA });

      const result = await service.addComment(postId.toString(), commenterId, {
        body: 'Nice post',
      });

      const visible = {
        _id: postId.toString(),
        status: 'PUBLISHED',
        'moderation.isHidden': false,
      };
      expect(model.findOne).toHaveBeenCalledWith(
        visible,
        { authorUserId: 1 },
        { session },
      );
      expect(model.updateOne).toHaveBeenCalledWith(
        visible,
        { $inc: { commentCount: 1 } },
        { session },
      );
      // The counter is the last write, after the comment insert.
      expect(commentModel.create.mock.invocationCallOrder[0]).toBeLessThan(
        model.updateOne.mock.invocationCallOrder[0],
      );
      const [docs, options] = commentModel.create.mock.calls[0];
      expect(options).toEqual({ session });
      expect(docs).toHaveLength(1);
      expect(docs[0].postId).toBe(postId);
      expect(docs[0].authorUserId.toString()).toBe(commenterId);
      expect(docs[0].body).toBe('Nice post');
      expect(session.commitTransaction).toHaveBeenCalledTimes(1);
      expect(session.abortTransaction).not.toHaveBeenCalled();
      expect(result).toEqual({
        id: commentId.toString(),
        author: { id: commenterId, name: 'Sam' },
        body: 'Nice post',
        createdAt,
        editedAt: null,
      });
    });

    it('throws NOT_FOUND for a malformed id without opening a transaction', async () => {
      await expect(
        service.addComment('not-an-id', commenterId, { body: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(connection.startSession).not.toHaveBeenCalled();
    });

    it('throws NOT_FOUND for an unknown, draft or hidden post and inserts nothing', async () => {
      arrangeComment(null);

      await expect(
        service.addComment(postId.toString(), commenterId, { body: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(commentModel.create).not.toHaveBeenCalled();
      expect(model.updateOne).not.toHaveBeenCalled();
      expect(session.abortTransaction).toHaveBeenCalledTimes(1);
      expect(session.commitTransaction).not.toHaveBeenCalled();
      expect(session.endSession).toHaveBeenCalledTimes(1);
    });

    it('aborts (discarding the inserted comment) when the post stops being visible mid-transaction', async () => {
      arrangeComment(
        { _id: postId, authorUserId: authorA },
        AccountStatus.ACTIVE,
        0,
      );

      await expect(
        service.addComment(postId.toString(), commenterId, { body: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(commentModel.create).toHaveBeenCalledTimes(1);
      expect(session.abortTransaction).toHaveBeenCalledTimes(1);
      expect(session.commitTransaction).not.toHaveBeenCalled();
    });

    it('aborts (rolling back the $inc) when the post author is deactivated (ACC-12)', async () => {
      arrangeComment(
        { _id: postId, authorUserId: authorA },
        AccountStatus.DEACTIVATED,
      );

      await expect(
        service.addComment(postId.toString(), commenterId, { body: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(commentModel.create).not.toHaveBeenCalled();
      expect(session.abortTransaction).toHaveBeenCalledTimes(1);
      expect(session.commitTransaction).not.toHaveBeenCalled();
    });

    it('aborts when the comment insert fails', async () => {
      arrangeComment({ _id: postId, authorUserId: authorA });
      commentModel.create.mockRejectedValue(new Error('insert failed'));

      await expect(
        service.addComment(postId.toString(), commenterId, { body: 'x' }),
      ).rejects.toThrow('insert failed');
      expect(model.updateOne).not.toHaveBeenCalled();
      expect(session.abortTransaction).toHaveBeenCalledTimes(1);
      expect(session.commitTransaction).not.toHaveBeenCalled();
    });
  });

  describe('like / unlike (BLG-06)', () => {
    const postOid = new Types.ObjectId();
    const postId = postOid.toString();
    const userOid = new Types.ObjectId();
    const user = userOid.toString();
    const visible = {
      _id: postId,
      status: 'PUBLISHED',
      'moderation.isHidden': false,
    };

    // findOne: the visibility check; findOneAndUpdate: the likeCount $inc.
    const arrange = ({
      found = { _id: postOid, authorUserId: authorA, likeCount: 3 } as unknown,
      authorStatus = AccountStatus.ACTIVE,
      countAfter = 4 as number | null,
    } = {}) => {
      model.findOne.mockReturnValue(chainOf(found));
      model.findOneAndUpdate.mockReturnValue(
        chainOf(countAfter === null ? null : { likeCount: countAfter }),
      );
      usersService.findPublicAuthorsByIds.mockResolvedValue(
        new Map([[authorA.toString(), { name: 'Jane', status: authorStatus }]]),
      );
      likeModel.create.mockResolvedValue([{}]);
    };
    const deleted = (deletedCount: number) =>
      likeModel.deleteOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ deletedCount }),
      });
    const duplicateLike = () =>
      Object.assign(new Error('E11000'), {
        code: 11000,
        keyPattern: { postId: 1, userId: 1 },
      });

    describe('like', () => {
      it('stores the like and increments likeCount in one transaction', async () => {
        arrange();

        await expect(service.like(postId, user)).resolves.toEqual({
          postId,
          liked: true,
          likeCount: 4,
        });
        expect(model.findOne).toHaveBeenCalledWith(
          visible,
          { authorUserId: 1 },
          { session },
        );
        expect(likeModel.create).toHaveBeenCalledWith(
          [{ postId: postOid, userId: userOid }],
          { session },
        );
        // The $inc repeats the visibility filter, so a post hidden meanwhile rolls back.
        expect(model.findOneAndUpdate).toHaveBeenCalledWith(
          { ...visible, _id: postOid },
          { $inc: { likeCount: 1 } },
          expect.objectContaining({ session }),
        );
        expect(session.commitTransaction).toHaveBeenCalledTimes(1);
      });

      it('is idempotent: a duplicate like does not increment and returns the current count', async () => {
        arrange();
        likeModel.create.mockRejectedValue(duplicateLike());

        await expect(service.like(postId, user)).resolves.toEqual({
          postId,
          liked: true,
          likeCount: 3,
        });
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
        expect(session.abortTransaction).toHaveBeenCalledTimes(1);
      });

      it('keeps the duplicate-like 200 when aborting the transaction fails', async () => {
        arrange();
        likeModel.create.mockRejectedValue(duplicateLike());
        session.abortTransaction.mockRejectedValue(new Error('abort failed'));

        await expect(service.like(postId, user)).resolves.toMatchObject({
          liked: true,
          likeCount: 3,
        });
      });

      it('rethrows a duplicate key on any other index', async () => {
        arrange();
        const other = Object.assign(new Error('E11000'), {
          code: 11000,
          keyPattern: { userId: 1 },
        });
        likeModel.create.mockRejectedValue(other);

        await expect(service.like(postId, user)).rejects.toBe(other);
      });

      it('rethrows unexpected errors from the like write', async () => {
        arrange();
        const boom = new Error('boom');
        likeModel.create.mockRejectedValue(boom);

        await expect(service.like(postId, user)).rejects.toBe(boom);
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
      });

      it('throws NOT_FOUND for a malformed id without querying', async () => {
        await expect(service.like('nope', user)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        expect(model.findOne).not.toHaveBeenCalled();
        expect(likeModel.create).not.toHaveBeenCalled();
      });

      it('throws NOT_FOUND and stores nothing for an unknown, draft or hidden post', async () => {
        arrange({ found: null });

        await expect(service.like(postId, user)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        expect(likeModel.create).not.toHaveBeenCalled();
        expect(session.commitTransaction).not.toHaveBeenCalled();
      });

      it('throws NOT_FOUND for a post by a deactivated author (ACC-12)', async () => {
        arrange({ authorStatus: AccountStatus.DEACTIVATED });

        await expect(service.like(postId, user)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        expect(likeModel.create).not.toHaveBeenCalled();
      });

      it('aborts (discarding the like) when the post stops being visible mid-transaction', async () => {
        arrange({ countAfter: null });

        await expect(service.like(postId, user)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        expect(likeModel.create).toHaveBeenCalledTimes(1);
        expect(session.abortTransaction).toHaveBeenCalledTimes(1);
        expect(session.commitTransaction).not.toHaveBeenCalled();
      });
    });

    describe('unlike', () => {
      it('removes the like and decrements likeCount in one transaction', async () => {
        arrange({ countAfter: 2 });
        deleted(1);

        await expect(service.unlike(postId, user)).resolves.toEqual({
          postId,
          liked: false,
          likeCount: 2,
        });
        expect(likeModel.deleteOne).toHaveBeenCalledWith(
          { postId: postOid, userId: userOid },
          { session },
        );
        // No visibility filter: the user's own like goes whatever the post's state.
        expect(model.findOneAndUpdate).toHaveBeenCalledWith(
          { _id: postOid },
          { $inc: { likeCount: -1 } },
          expect.objectContaining({ session }),
        );
        expect(model.findOne).not.toHaveBeenCalled();
        expect(session.commitTransaction).toHaveBeenCalledTimes(1);
      });

      it.each([
        ['hidden, unpublished or unknown', { found: null }],
        [
          'by a deactivated author',
          { authorStatus: AccountStatus.DEACTIVATED },
        ],
      ])(
        'removes an existing like from a post that is now %s',
        async (_name, state) => {
          arrange({ ...state, countAfter: 0 });
          deleted(1);

          await expect(service.unlike(postId, user)).resolves.toEqual({
            postId,
            liked: false,
            likeCount: 0,
          });
          expect(model.findOneAndUpdate).toHaveBeenCalledTimes(1);
        },
      );

      it('does not decrement when there was no like to remove', async () => {
        arrange({
          found: { _id: postOid, authorUserId: authorA, likeCount: 5 },
        });
        deleted(0);

        await expect(service.unlike(postId, user)).resolves.toEqual({
          postId,
          liked: false,
          likeCount: 5,
        });
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
        expect(model.findOne).toHaveBeenCalledWith(
          visible,
          { authorUserId: 1, likeCount: 1 },
          { session },
        );
      });

      it.each([
        ['an unknown, draft or hidden post', { found: null }],
        [
          'a post by a deactivated author',
          { authorStatus: AccountStatus.DEACTIVATED },
        ],
      ])(
        'throws NOT_FOUND with no like to remove on %s',
        async (_name, state) => {
          arrange(state);
          deleted(0);

          await expect(service.unlike(postId, user)).rejects.toBeInstanceOf(
            NotFoundException,
          );
          expect(model.findOneAndUpdate).not.toHaveBeenCalled();
        },
      );

      it('throws NOT_FOUND for a malformed id without opening a transaction', async () => {
        await expect(service.unlike('nope', user)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        expect(connection.startSession).not.toHaveBeenCalled();
        expect(likeModel.deleteOne).not.toHaveBeenCalled();
      });

      it('aborts (restoring the like) when the post was deleted mid-transaction', async () => {
        arrange({ countAfter: null });
        deleted(1);

        await expect(service.unlike(postId, user)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        expect(session.abortTransaction).toHaveBeenCalledTimes(1);
        expect(session.commitTransaction).not.toHaveBeenCalled();
      });
    });
  });

  describe('update and remove (BLG-04)', () => {
    const owner = new Types.ObjectId();
    const ownerId = owner.toHexString();
    const postId = new Types.ObjectId();
    const firstPublish = new Date('2026-01-01');

    const execOf = (result: unknown) => ({
      exec: jest.fn().mockResolvedValue(result),
    });
    const arrangeExisting = (existing: Record<string, unknown> | null) => {
      model.findById.mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(
          existing && {
            _id: postId,
            authorUserId: owner,
            publishedAt: null,
            images: [],
            ...existing,
          },
        ),
      });
    };
    const arrangeUpdated = () =>
      model.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: { $set: Record<string, unknown> }) =>
          execOf(
            fakeDoc({
              authorUserId: owner,
              title: 'Old',
              slug: 'old-1234abcd',
              body: 'Old body',
              status: BlogPostStatus.DRAFT,
              publishedAt: null,
              ...update.$set,
            }),
          ),
      );
    const setOf = () =>
      (model.findOneAndUpdate.mock.calls[0][1] as { $set: object }).$set;

    describe('update', () => {
      it('sets only the fields sent and keeps the slug', async () => {
        arrangeExisting({});
        arrangeUpdated();

        const view = await service.update(ownerId, postId.toHexString(), {
          title: 'New title',
        });

        expect(setOf()).toEqual({ title: 'New title' });
        expect(view.title).toBe('New title');
        expect(view.slug).toBe('old-1234abcd');
        const [filter, , options] = model.findOneAndUpdate.mock.calls[0];
        expect(filter).toEqual({ _id: postId, authorUserId: owner });
        expect(options).toMatchObject({
          returnDocument: 'after',
          runValidators: true,
        });
      });

      it('replaces body and tags', async () => {
        arrangeExisting({});
        arrangeUpdated();

        await service.update(ownerId, postId.toHexString(), {
          body: 'New body',
          tags: [],
        });

        expect(setOf()).toEqual({ body: 'New body', tags: [] });
      });

      it('sets publishedAt when a draft is published for the first time', async () => {
        arrangeExisting({ publishedAt: null });
        arrangeUpdated();

        const view = await service.update(ownerId, postId.toHexString(), {
          status: BlogPostStatus.PUBLISHED,
        });

        expect(view.status).toBe(BlogPostStatus.PUBLISHED);
        expect(view.publishedAt).toBeInstanceOf(Date);
      });

      it('keeps the first publish date when unpublished and republished', async () => {
        arrangeExisting({ publishedAt: firstPublish });
        arrangeUpdated();

        await service.update(ownerId, postId.toHexString(), {
          status: BlogPostStatus.DRAFT,
        });
        expect(setOf()).toEqual({
          status: BlogPostStatus.DRAFT,
          publishedAt: firstPublish,
        });

        model.findOneAndUpdate.mockClear();
        await service.update(ownerId, postId.toHexString(), {
          status: BlogPostStatus.PUBLISHED,
        });
        expect(setOf()).toEqual({
          status: BlogPostStatus.PUBLISHED,
          publishedAt: firstPublish,
        });
      });

      it('leaves status and publishedAt alone when status is not sent', async () => {
        arrangeExisting({ publishedAt: firstPublish });
        arrangeUpdated();

        await service.update(ownerId, postId.toHexString(), { title: 'X' });

        expect(setOf()).not.toHaveProperty('status');
        expect(setOf()).not.toHaveProperty('publishedAt');
      });

      it('returns 404 for a malformed id without querying', async () => {
        await expect(
          service.update(ownerId, 'not-an-id', { title: 'X' }),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(model.findById).not.toHaveBeenCalled();
      });

      it('returns 404 for an unknown post', async () => {
        arrangeExisting(null);

        await expect(
          service.update(ownerId, postId.toHexString(), { title: 'X' }),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
      });

      it('returns 403 for a post by another author and changes nothing', async () => {
        arrangeExisting({ authorUserId: new Types.ObjectId() });

        const error = await service
          .update(ownerId, postId.toHexString(), { title: 'X' })
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(ForbiddenException);
        expect((error as ForbiddenException).getResponse()).toMatchObject({
          code: 'FORBIDDEN',
        });
        expect(model.findOneAndUpdate).not.toHaveBeenCalled();
      });

      it('returns 404 when the post is deleted before the write', async () => {
        arrangeExisting({});
        model.findOneAndUpdate.mockReturnValue(execOf(null));

        await expect(
          service.update(ownerId, postId.toHexString(), { title: 'X' }),
        ).rejects.toBeInstanceOf(NotFoundException);
      });

      describe('linking an itinerary (BLG-13)', () => {
        const itineraryId = new Types.ObjectId().toHexString();
        const someoneElse = new Types.ObjectId().toHexString();
        const summary = (ownerUserId: string, visibility: Visibility) => ({
          id: itineraryId,
          ownerUserId,
          title: 'Nile trip',
          visibility,
        });
        const withOwnerStatus = (status: AccountStatus) =>
          usersService.findPublicAuthorsByIds.mockResolvedValue(
            new Map([[someoneElse, { name: 'Sam', status }]]),
          );
        const link = () =>
          service.update(ownerId, postId.toHexString(), { itineraryId });
        const expectNotLinkable = async () => {
          const error = await link().catch((e: unknown) => e);
          expect(error).toBeInstanceOf(NotFoundException);
          expect((error as NotFoundException).getResponse()).toMatchObject({
            code: 'NOT_FOUND',
            message: 'Itinerary not found',
          });
          expect(model.findOneAndUpdate).not.toHaveBeenCalled();
        };

        it("links one of the author's own itineraries, even a private one", async () => {
          arrangeExisting({});
          arrangeUpdated();
          itinerariesService.findLinkSummary.mockResolvedValue(
            summary(ownerId, Visibility.PRIVATE),
          );

          const view = await link();

          expect(itinerariesService.findLinkSummary).toHaveBeenCalledWith(
            itineraryId,
          );
          expect(setOf()).toEqual({
            itineraryId: new Types.ObjectId(itineraryId),
          });
          expect(view.itineraryId).toBe(itineraryId);
          // Own itinerary: no owner-status lookup needed.
          expect(usersService.findPublicAuthorsByIds).not.toHaveBeenCalled();
        });

        it("links someone else's PUBLIC itinerary when its owner is active", async () => {
          arrangeExisting({});
          arrangeUpdated();
          itinerariesService.findLinkSummary.mockResolvedValue(
            summary(someoneElse, Visibility.PUBLIC),
          );
          withOwnerStatus(AccountStatus.ACTIVE);

          const view = await link();

          expect(usersService.findPublicAuthorsByIds).toHaveBeenCalledWith([
            someoneElse,
          ]);
          expect(view.itineraryId).toBe(itineraryId);
        });

        it("returns the same 404 as a missing one for someone else's PRIVATE itinerary (ACC-11)", async () => {
          arrangeExisting({});
          itinerariesService.findLinkSummary.mockResolvedValue(
            summary(someoneElse, Visibility.PRIVATE),
          );
          await expectNotLinkable();
        });

        it('returns 404 for an unknown itinerary', async () => {
          arrangeExisting({});
          itinerariesService.findLinkSummary.mockResolvedValue(null);
          await expectNotLinkable();
        });

        it('returns 404 for a PUBLIC itinerary whose owner is deactivated (ACC-12)', async () => {
          arrangeExisting({});
          itinerariesService.findLinkSummary.mockResolvedValue(
            summary(someoneElse, Visibility.PUBLIC),
          );
          withOwnerStatus(AccountStatus.DEACTIVATED);
          await expectNotLinkable();
        });

        it('unlinks with null without looking the itinerary up', async () => {
          arrangeExisting({});
          arrangeUpdated();

          const view = await service.update(ownerId, postId.toHexString(), {
            itineraryId: null,
          });

          expect(setOf()).toEqual({ itineraryId: null });
          expect(view.itineraryId).toBeNull();
          expect(itinerariesService.findLinkSummary).not.toHaveBeenCalled();
        });

        it('leaves the link alone when itineraryId is not sent', async () => {
          arrangeExisting({});
          arrangeUpdated();

          await service.update(ownerId, postId.toHexString(), { title: 'X' });

          expect(setOf()).not.toHaveProperty('itineraryId');
          expect(itinerariesService.findLinkSummary).not.toHaveBeenCalled();
        });

        it('checks post ownership first: a non-author gets 403 and nothing is looked up', async () => {
          arrangeExisting({ authorUserId: new Types.ObjectId() });

          await expect(link()).rejects.toBeInstanceOf(ForbiddenException);
          expect(itinerariesService.findLinkSummary).not.toHaveBeenCalled();
        });
      });
    });

    describe('remove', () => {
      // `deleted` is what findOneAndDelete returns: the deleted post, or null if it was gone.
      const arrangeCascade = (
        deleted: { images: { storageKey: string }[] } | null = { images: [] },
      ) => {
        model.findOneAndDelete.mockReturnValue({
          lean: jest.fn().mockReturnThis(),
          ...execOf(deleted),
        });
        commentModel.find.mockReturnValue({
          lean: jest.fn().mockReturnThis(),
          ...execOf(commentRows),
        });
        commentModel.deleteMany.mockReturnValue(execOf({ deletedCount: 2 }));
        likeModel.deleteMany.mockReturnValue(execOf({ deletedCount: 3 }));
        storageService.delete.mockResolvedValue(undefined);
      };
      const commentRows = [
        { _id: new Types.ObjectId() },
        { _id: new Types.ObjectId() },
      ];

      // GEN-10 / SCHEMA §9: the post's and its comments' reports are closed in the same
      // transaction, through the handler the administration module registers.
      it('hands the post and its comments to the report handler, inside the transaction', async () => {
        arrangeExisting({});
        arrangeCascade();
        const handler = jest.fn().mockResolvedValue(undefined);
        service.onContentRemoved(handler);

        await service.remove(ownerId, postId.toHexString());

        expect(commentModel.find).toHaveBeenCalledWith(
          { postId },
          { _id: 1 },
          { session },
        );
        expect(handler).toHaveBeenCalledWith(
          [
            { type: 'BLOG_POST', ids: [postId] },
            { type: 'COMMENT', ids: commentRows.map((row) => row._id) },
          ],
          session,
        );
        expect(handler.mock.invocationCallOrder[0]).toBeLessThan(
          session.commitTransaction.mock.invocationCallOrder[0],
        );
      });

      it('rolls the delete back when closing the reports fails', async () => {
        arrangeExisting({});
        arrangeCascade();
        service.onContentRemoved(
          jest.fn().mockRejectedValue(new Error('reports down')),
        );

        await expect(
          service.remove(ownerId, postId.toHexString()),
        ).rejects.toThrow('reports down');
        expect(session.commitTransaction).not.toHaveBeenCalled();
        expect(storageService.delete).not.toHaveBeenCalled();
      });

      it('deletes the post, its comments, likes and image files', async () => {
        arrangeExisting({
          images: [{ storageKey: 'a.png' }, { storageKey: 'b.jpg' }],
        });
        arrangeCascade({
          images: [{ storageKey: 'a.png' }, { storageKey: 'b.jpg' }],
        });

        await expect(
          service.remove(ownerId, postId.toHexString()),
        ).resolves.toBeUndefined();

        expect(model.findOneAndDelete).toHaveBeenCalledWith(
          { _id: postId, authorUserId: owner },
          { session, projection: { 'images.storageKey': 1 } },
        );
        expect(commentModel.deleteMany).toHaveBeenCalledWith(
          { postId },
          { session },
        );
        expect(likeModel.deleteMany).toHaveBeenCalledWith(
          { postId },
          { session },
        );
        expect(session.commitTransaction).toHaveBeenCalledTimes(1);
        expect(storageService.delete).toHaveBeenCalledWith('a.png');
        expect(storageService.delete).toHaveBeenCalledWith('b.jpg');
      });

      it('deletes the files of the post actually deleted, not of the earlier read', async () => {
        // Between the ownership read and the delete, BLG-10 attached late.png and removed
        // b.jpg (whose file that request already deleted).
        arrangeExisting({
          images: [{ storageKey: 'a.png' }, { storageKey: 'b.jpg' }],
        });
        arrangeCascade({
          images: [{ storageKey: 'a.png' }, { storageKey: 'late.png' }],
        });

        await service.remove(ownerId, postId.toHexString());

        expect(storageService.delete.mock.calls).toEqual([
          ['a.png'],
          ['late.png'],
        ]);
      });

      it('rolls the post delete back when the cascade fails, keeping the files', async () => {
        arrangeExisting({ images: [{ storageKey: 'a.png' }] });
        arrangeCascade();
        likeModel.deleteMany.mockReturnValue({
          exec: jest.fn().mockRejectedValue(new Error('likes down')),
        });

        await expect(
          service.remove(ownerId, postId.toHexString()),
        ).rejects.toThrow('likes down');
        expect(session.abortTransaction).toHaveBeenCalledTimes(1);
        expect(session.commitTransaction).not.toHaveBeenCalled();
        expect(storageService.delete).not.toHaveBeenCalled();
      });

      it('still succeeds when deleting a stored file fails', async () => {
        arrangeExisting({ images: [{ storageKey: 'a.png' }] });
        arrangeCascade();
        storageService.delete.mockRejectedValue(new Error('disk'));

        await expect(
          service.remove(ownerId, postId.toHexString()),
        ).resolves.toBeUndefined();
      });

      it('returns 403 for a post by another author and deletes nothing', async () => {
        arrangeExisting({ authorUserId: new Types.ObjectId() });

        await expect(
          service.remove(ownerId, postId.toHexString()),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(model.findOneAndDelete).not.toHaveBeenCalled();
        expect(commentModel.deleteMany).not.toHaveBeenCalled();
        expect(likeModel.deleteMany).not.toHaveBeenCalled();
      });

      it('returns 404 for a malformed or unknown id', async () => {
        await expect(service.remove(ownerId, 'nope')).rejects.toBeInstanceOf(
          NotFoundException,
        );

        arrangeExisting(null);
        await expect(
          service.remove(ownerId, postId.toHexString()),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(model.findOneAndDelete).not.toHaveBeenCalled();
      });

      it('returns 404 and skips the cascade when the post is already gone', async () => {
        arrangeExisting({});
        arrangeCascade(null);

        await expect(
          service.remove(ownerId, postId.toHexString()),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(commentModel.deleteMany).not.toHaveBeenCalled();
        expect(likeModel.deleteMany).not.toHaveBeenCalled();
      });
    });

    describe('getMine', () => {
      const doc = (fields: Record<string, unknown>) => ({
        id: postId.toHexString(),
        authorUserId: owner,
        title: 'Draft',
        slug: 'draft-1',
        body: 'full body',
        status: BlogPostStatus.DRAFT,
        publishedAt: null,
        tags: [],
        likeCount: 0,
        commentCount: 0,
        moderation: { isHidden: false },
        ...fields,
      });

      it('returns the author their own draft with its body', async () => {
        model.findById.mockReturnValue(execOf(doc({})));

        await expect(
          service.getMine(ownerId, postId.toHexString()),
        ).resolves.toMatchObject({
          id: postId.toHexString(),
          body: 'full body',
          status: BlogPostStatus.DRAFT,
          isHidden: false,
        });
      });

      it('shows the author a post hidden by moderation, flagged as hidden', async () => {
        model.findById.mockReturnValue(
          execOf(
            doc({
              status: BlogPostStatus.PUBLISHED,
              moderation: { isHidden: true },
            }),
          ),
        );

        await expect(
          service.getMine(ownerId, postId.toHexString()),
        ).resolves.toMatchObject({ isHidden: true });
      });

      it("returns 403 for someone else's post", async () => {
        model.findById.mockReturnValue(
          execOf(doc({ authorUserId: new Types.ObjectId() })),
        );

        await expect(
          service.getMine(ownerId, postId.toHexString()),
        ).rejects.toBeInstanceOf(ForbiddenException);
      });

      it('returns 404 for a malformed or unknown id', async () => {
        await expect(service.getMine(ownerId, 'nope')).rejects.toBeInstanceOf(
          NotFoundException,
        );
        model.findById.mockReturnValue(execOf(null));
        await expect(
          service.getMine(ownerId, postId.toHexString()),
        ).rejects.toBeInstanceOf(NotFoundException);
      });
    });
  });

  describe('updateComment / deleteComment (BLG-07)', () => {
    const me = new Types.ObjectId();
    const other = new Types.ObjectId();
    const commentId = new Types.ObjectId();
    const postId = new Types.ObjectId();
    const createdAt = new Date('2026-03-01');
    const found = (value: unknown) => ({
      lean: () => ({ exec: () => Promise.resolve(value) }),
    });

    const arrangeManage = ({
      comment = { postId, authorUserId: me } as unknown,
      post = { authorUserId: authorA } as unknown,
      postAuthorStatus = AccountStatus.ACTIVE,
    } = {}) => {
      commentModel.findOne.mockReturnValue(found(comment));
      model.findOne.mockReturnValue(found(post));
      model.updateOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({}),
      });
      commentModel.deleteOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ deletedCount: 1 }),
      });
      commentModel.findOneAndUpdate.mockReturnValue(
        found({
          _id: commentId,
          body: 'New',
          createdAt,
          editedAt: new Date(),
        }),
      );
      usersService.findPublicAuthorsByIds.mockImplementation((ids: string[]) =>
        Promise.resolve(
          new Map(
            ids.map((id) => [
              id,
              id === me.toString()
                ? { name: 'Me', status: AccountStatus.ACTIVE }
                : { name: 'Jane', status: postAuthorStatus },
            ]),
          ),
        ),
      );
    };
    const edit = () =>
      service.updateComment(commentId.toString(), me.toString(), {
        body: 'New',
      });
    const remove = () =>
      service.deleteComment(commentId.toString(), me.toString());

    it('edits the own comment and sets editedAt', async () => {
      arrangeManage();

      const result = await edit();

      const [filter, update, options] =
        commentModel.findOneAndUpdate.mock.calls[0];
      expect(filter._id).toBe(commentId.toString());
      expect(filter.authorUserId.toString()).toBe(me.toString());
      expect(update.$set.body).toBe('New');
      expect(update.$set.editedAt).toBeInstanceOf(Date);
      expect(options).toEqual({ returnDocument: 'after' });
      // A hidden comment cannot be edited, even if it was hidden after the check.
      expect(filter['moderation.isHidden']).toBe(false);
      expect(result).toMatchObject({
        id: commentId.toString(),
        author: { id: me.toString(), name: 'Me' },
        body: 'New',
        createdAt,
      });
      expect(result.editedAt).toBeInstanceOf(Date);
    });

    it('throws NOT_FOUND for a malformed id and for an unknown or hidden comment', async () => {
      await expect(
        service.updateComment('nope', me.toString(), { body: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);

      arrangeManage({ comment: null });
      await expect(edit()).rejects.toBeInstanceOf(NotFoundException);
      expect(commentModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('throws NOT_FOUND when the post is not visible or its author is deactivated', async () => {
      arrangeManage({ post: null });
      await expect(edit()).rejects.toBeInstanceOf(NotFoundException);

      arrangeManage({ postAuthorStatus: AccountStatus.DEACTIVATED });
      await expect(edit()).rejects.toBeInstanceOf(NotFoundException);
    });

    it("throws FORBIDDEN when editing someone else's comment", async () => {
      arrangeManage({ comment: { postId, authorUserId: other } });

      await expect(edit()).rejects.toBeInstanceOf(ForbiddenException);
      expect(commentModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('deletes the own comment and decrements commentCount in one transaction', async () => {
      arrangeManage();

      await remove();

      const [filter, options] = commentModel.deleteOne.mock.calls[0];
      expect(filter._id).toBe(commentId.toString());
      expect(options).toEqual({ session });
      expect(model.updateOne).toHaveBeenCalledWith(
        { _id: postId, commentCount: { $gt: 0 } },
        { $inc: { commentCount: -1 } },
        { session },
      );
      expect(commentModel.deleteOne.mock.invocationCallOrder[0]).toBeLessThan(
        model.updateOne.mock.invocationCallOrder[0],
      );
      expect(session.commitTransaction).toHaveBeenCalledTimes(1);
    });

    it("throws FORBIDDEN when deleting someone else's comment and deletes nothing", async () => {
      arrangeManage({ comment: { postId, authorUserId: other } });

      await expect(remove()).rejects.toBeInstanceOf(ForbiddenException);
      expect(commentModel.deleteOne).not.toHaveBeenCalled();
      expect(model.updateOne).not.toHaveBeenCalled();
      expect(session.abortTransaction).toHaveBeenCalled();
    });

    it('throws NOT_FOUND for a malformed id without opening a transaction', async () => {
      await expect(
        service.deleteComment('nope', me.toString()),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(connection.startSession).not.toHaveBeenCalled();
    });

    it('leaves the counter alone when nothing was deleted', async () => {
      arrangeManage();
      commentModel.deleteOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ deletedCount: 0 }),
      });

      await expect(remove()).rejects.toBeInstanceOf(NotFoundException);
      expect(model.updateOne).not.toHaveBeenCalled();
    });

    it.each([
      ['the post is no longer visible', { post: null }],
      [
        'the post author is deactivated',
        { postAuthorStatus: AccountStatus.DEACTIVATED },
      ],
      [
        'the comment was hidden by a moderator',
        {
          comment: { postId, authorUserId: me, moderation: { isHidden: true } },
        },
      ],
    ])('lets the author delete their comment when %s', async (_name, state) => {
      arrangeManage(state as Parameters<typeof arrangeManage>[0]);

      await expect(remove()).resolves.toBeUndefined();

      expect(commentModel.deleteOne).toHaveBeenCalled();
      expect(model.findOne).not.toHaveBeenCalled();
      expect(session.commitTransaction).toHaveBeenCalledTimes(1);
    });

    // GEN-10: hiding already took the comment out of commentCount.
    it('does not decrement commentCount again for a comment a moderator hid', async () => {
      arrangeManage({
        comment: { postId, authorUserId: me, moderation: { isHidden: true } },
      });

      await remove();

      expect(model.updateOne).not.toHaveBeenCalled();
    });

    it('hands the deleted comment to the report handler, inside the transaction', async () => {
      arrangeManage();
      const handler = jest.fn().mockResolvedValue(undefined);
      service.onContentRemoved(handler);

      await remove();

      expect(handler).toHaveBeenCalledWith(
        [{ type: 'COMMENT', ids: [commentId] }],
        session,
      );
      expect(handler.mock.invocationCallOrder[0]).toBeLessThan(
        session.commitTransaction.mock.invocationCallOrder[0],
      );
    });

    it('does not call the report handler when nothing was deleted', async () => {
      arrangeManage();
      commentModel.deleteOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ deletedCount: 0 }),
      });
      const handler = jest.fn();
      service.onContentRemoved(handler);

      await expect(remove()).rejects.toBeInstanceOf(NotFoundException);
      expect(handler).not.toHaveBeenCalled();
    });

    it("refuses to edit the author's comment once a moderator hid it (403)", async () => {
      arrangeManage({
        comment: { postId, authorUserId: me, moderation: { isHidden: true } },
      });

      await expect(edit()).rejects.toBeInstanceOf(ForbiddenException);
      expect(commentModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it("hides another user's hidden comment behind 404 for both edit and delete (GEN-10)", async () => {
      arrangeManage({
        comment: {
          postId,
          authorUserId: other,
          moderation: { isHidden: true },
        },
      });

      await expect(edit()).rejects.toBeInstanceOf(NotFoundException);
      await expect(remove()).rejects.toBeInstanceOf(NotFoundException);
      expect(commentModel.deleteOne).not.toHaveBeenCalled();
    });

    it('returns 404 when the comment was deleted or hidden between the check and the edit', async () => {
      arrangeManage();
      commentModel.findOneAndUpdate.mockReturnValue(found(null));

      await expect(edit()).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
