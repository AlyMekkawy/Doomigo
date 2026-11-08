import { Test, TestingModule } from '@nestjs/testing';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { BlogController } from './blog.controller';
import { BlogService } from './blog.service';

describe('BlogController', () => {
  let controller: BlogController;
  const blogService = { listMine: jest.fn() };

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

  it('mine delegates to the service with the current user id', async () => {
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
