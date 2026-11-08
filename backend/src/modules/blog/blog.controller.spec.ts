import { Test, TestingModule } from '@nestjs/testing';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { BlogController } from './blog.controller';
import { BlogService } from './blog.service';
import { ListPostsQueryDto } from './dto/list-posts-query.dto';

describe('BlogController', () => {
  let controller: BlogController;
  const blogService = {
    listPublished: jest.fn(),
    getPublished: jest.fn(),
    attachItinerary: jest.fn(),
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

  it('delegates the public list to the service', async () => {
    const query = { page: 2, limit: 5, tag: 'cairo' } as ListPostsQueryDto;
    const result = { items: [], page: 2, limit: 5, total: 0 };
    blogService.listPublished.mockResolvedValue(result);

    await expect(controller.list(query)).resolves.toBe(result);
    expect(blogService.listPublished).toHaveBeenCalledWith(query);
  });

  it('delegates the post page to the service', async () => {
    const result = { id: 'abc', comments: [] };
    blogService.getPublished.mockResolvedValue(result);

    await expect(controller.getOne('abc')).resolves.toBe(result);
    expect(blogService.getPublished).toHaveBeenCalledWith('abc');
  });

  it('delegates attach itinerary with the current user id', async () => {
    const result = { id: 'abc', itineraryId: 'it1' };
    blogService.attachItinerary.mockResolvedValue(result);

    await expect(
      controller.attachItinerary('abc', { itineraryId: 'it1' }, {
        id: 'user1',
      } as never),
    ).resolves.toBe(result);
    expect(blogService.attachItinerary).toHaveBeenCalledWith('abc', 'user1', 'it1');
  });
});
