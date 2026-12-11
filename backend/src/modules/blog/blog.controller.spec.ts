import { BadRequestException } from '@nestjs/common';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { BlogPostStatus } from './blog.enums';
import { BlogController } from './blog.controller';
import { BlogService } from './blog.service';
import { CreateCommentDto } from './dto/create-comment.dto';
import { CreatePostDto } from './dto/create-post.dto';
import { ListPostsQueryDto } from './dto/list-posts-query.dto';
import { UpdatePostDto } from './dto/update-post.dto';

describe('BlogController', () => {
  let controller: BlogController;
  const blogService = {
    create: jest.fn(),
    listMine: jest.fn(),
    listPublished: jest.fn(),
    getPublished: jest.fn(),
    addComment: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    like: jest.fn(),
    unlike: jest.fn(),
  };

  describe('edit and delete (BLG-04)', () => {
    const user = { id: 'u1' } as AuthenticatedUser;

    it('edits the post as the authenticated user', async () => {
      const dto: UpdatePostDto = { title: 'New' };
      blogService.update.mockResolvedValue({ id: 'p1', title: 'New' });

      await expect(controller.update('p1', dto, user)).resolves.toEqual({
        id: 'p1',
        title: 'New',
      });
      expect(blogService.update).toHaveBeenCalledWith('u1', 'p1', dto);
    });

    it('accepts an edit that only changes the status', async () => {
      const dto: UpdatePostDto = { status: BlogPostStatus.PUBLISHED };
      blogService.update.mockResolvedValue({ id: 'p1' });

      await controller.update('p1', dto, user);
      expect(blogService.update).toHaveBeenCalledWith('u1', 'p1', dto);
    });

    // Project Description §8.9: PATCH /api/posts/:id/itinerary, the same update as itineraryId on
    // PATCH /api/posts/:id.
    it('PATCH :id/itinerary links or unlinks through the same update, with a session (BLG-13)', async () => {
      blogService.update.mockResolvedValue({ id: 'p1' });

      for (const itineraryId of ['6650f1c2a1b2c3d4e5f60718', null]) {
        await expect(
          controller.linkItinerary('p1', { itineraryId }, user),
        ).resolves.toEqual({ id: 'p1' });
        expect(blogService.update).toHaveBeenLastCalledWith('u1', 'p1', {
          itineraryId,
        });
      }
      const handler = Object.getOwnPropertyDescriptor(
        BlogController.prototype,
        'linkItinerary',
      )!.value as object;
      expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([
        JwtAuthGuard,
        RolesGuard,
      ]);
      expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual([Role.TRAVELER]);
      expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(':id/itinerary');
    });

    it('accepts an edit that only links or unlinks an itinerary (BLG-13)', async () => {
      blogService.update.mockResolvedValue({ id: 'p1' });

      for (const dto of [
        { itineraryId: '6650f1c2a1b2c3d4e5f60718' },
        { itineraryId: null },
      ] as UpdatePostDto[]) {
        await controller.update('p1', dto, user);
        expect(blogService.update).toHaveBeenLastCalledWith('u1', 'p1', dto);
      }
    });

    it('rejects an edit with no fields', () => {
      let error: unknown;
      try {
        void controller.update('p1', {}, user);
      } catch (e) {
        error = e;
      }

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: {
          body: [
            'Provide at least one of title, body, tags, status or itineraryId',
          ],
        },
      });
      expect(blogService.update).not.toHaveBeenCalled();
    });

    it('deletes the post as the authenticated user', async () => {
      blogService.remove.mockResolvedValue(undefined);

      await expect(controller.remove('p1', user)).resolves.toBeUndefined();
      expect(blogService.remove).toHaveBeenCalledWith('u1', 'p1');
    });
  });

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [BlogController],
      providers: [{ provide: BlogService, useValue: blogService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(OptionalJwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<BlogController>(BlogController);
  });

  it('delegates the public list to the service (BLG-02)', async () => {
    const query = { page: 2, limit: 5, tag: 'cairo' } as ListPostsQueryDto;
    const result = { items: [], page: 2, limit: 5, total: 0 };
    blogService.listPublished.mockResolvedValue(result);

    await expect(controller.list(query)).resolves.toBe(result);
    expect(blogService.listPublished).toHaveBeenCalledWith(query);
  });

  it('delegates the post page and comment paging to the service (BLG-02)', async () => {
    const result = {
      id: 'abc',
      comments: { items: [], page: 2, limit: 5, total: 0 },
    };
    const query = { page: 2, limit: 5 };
    blogService.getPublished.mockResolvedValue(result);

    await expect(controller.getOne('abc', query)).resolves.toBe(result);
    expect(blogService.getPublished).toHaveBeenCalledWith(
      'abc',
      query,
      undefined,
    );
  });

  it('creates a post for the authenticated user (BLG-01)', async () => {
    const dto = { title: 'T', body: 'B' } as CreatePostDto;
    const user = { id: 'u1' } as AuthenticatedUser;
    blogService.create.mockResolvedValue({ id: 'p1' });

    await expect(controller.create(dto, user)).resolves.toEqual({ id: 'p1' });
    expect(blogService.create).toHaveBeenCalledWith('u1', dto);
  });

  it('mine delegates to the service with the current user id (BLG-03)', async () => {
    const page = { items: [], page: 2, limit: 5, total: 0 };
    blogService.listMine.mockResolvedValue(page);
    const query = { page: 2, limit: 5 };

    const result = await controller.mine(query, {
      id: 'u1',
      role: 'USER',
      sessionId: 's1',
    } as never);

    expect(blogService.listMine).toHaveBeenCalledWith('u1', query);
    expect(result).toBe(page);
  });

  it('adds a comment as the authenticated user (BLG-05)', async () => {
    const dto = { body: 'Nice' } as CreateCommentDto;
    const user = { id: 'u1' } as AuthenticatedUser;
    const comment = { id: 'c1', body: 'Nice' };
    blogService.addComment.mockResolvedValue(comment);

    await expect(controller.addComment('p1', dto, user)).resolves.toBe(comment);
    expect(blogService.addComment).toHaveBeenCalledWith('p1', 'u1', dto);
  });

  it('likes a post as the current user (BLG-06)', async () => {
    const state = { postId: 'p1', liked: true, likeCount: 1 };
    blogService.like.mockResolvedValue(state);

    await expect(
      controller.like('p1', { id: 'u1' } as AuthenticatedUser),
    ).resolves.toBe(state);
    expect(blogService.like).toHaveBeenCalledWith('p1', 'u1');
  });

  it('removes the current user like (BLG-06)', async () => {
    const state = { postId: 'p1', liked: false, likeCount: 0 };
    blogService.unlike.mockResolvedValue(state);

    await expect(
      controller.unlike('p1', { id: 'u1' } as AuthenticatedUser),
    ).resolves.toBe(state);
    expect(blogService.unlike).toHaveBeenCalledWith('p1', 'u1');
  });
});
