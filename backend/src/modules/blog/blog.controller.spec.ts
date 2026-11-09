import { Test, TestingModule } from '@nestjs/testing';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { BlogController } from './blog.controller';
import { BlogService } from './blog.service';
import { CreatePostDto } from './dto/create-post.dto';
import { ListPostsQueryDto } from './dto/list-posts-query.dto';

describe('BlogController', () => {
  let controller: BlogController;
  const blogService = {
    create: jest.fn(),
    listMine: jest.fn(),
    listPublished: jest.fn(),
    getPublished: jest.fn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [BlogController],
      providers: [{ provide: BlogService, useValue: blogService }],
    })
      .overrideGuard(JwtAuthGuard)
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
    const result = { id: 'abc', comments: { items: [], page: 2, limit: 5, total: 0 } };
    const query = { page: 2, limit: 5 };
    blogService.getPublished.mockResolvedValue(result);

    await expect(controller.getOne('abc', query)).resolves.toBe(result);
    expect(blogService.getPublished).toHaveBeenCalledWith('abc', query);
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
});
