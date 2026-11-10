import { Test, TestingModule } from '@nestjs/testing';

import { BlogService } from './blog.service';
import { TagsController } from './tags.controller';

describe('TagsController (BLG-08)', () => {
  let controller: TagsController;
  const blogService = { listPublished: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [TagsController],
      providers: [{ provide: BlogService, useValue: blogService }],
    }).compile();

    controller = module.get<TagsController>(TagsController);
  });

  it('lists published posts for the tag, keeping page and limit', async () => {
    const result = { items: [], page: 2, limit: 5, total: 0 };
    blogService.listPublished.mockResolvedValue(result);

    await expect(
      controller.listPosts({ tag: 'cairo' }, { page: 2, limit: 5 }),
    ).resolves.toBe(result);
    expect(blogService.listPublished).toHaveBeenCalledWith({
      page: 2,
      limit: 5,
      tag: 'cairo',
    });
  });
});
