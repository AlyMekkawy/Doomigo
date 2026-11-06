import { Test, TestingModule } from '@nestjs/testing';

import { BlogController } from './blog.controller';
import { BlogService } from './blog.service';
import { ListPostsQueryDto } from './dto/list-posts-query.dto';

describe('BlogController', () => {
  let controller: BlogController;
  const blogService = { listPublished: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [BlogController],
      providers: [{ provide: BlogService, useValue: blogService }],
    }).compile();

    controller = module.get<BlogController>(BlogController);
  });

  it('delegates the public list to the service', async () => {
    const query = { page: 2, limit: 5, tag: 'cairo' } as ListPostsQueryDto;
    const result = { items: [], page: 2, limit: 5, total: 0 };
    blogService.listPublished.mockResolvedValue(result);

    await expect(controller.list(query)).resolves.toBe(result);
    expect(blogService.listPublished).toHaveBeenCalledWith(query);
  });
});
