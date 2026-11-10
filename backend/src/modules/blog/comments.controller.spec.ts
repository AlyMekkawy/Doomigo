import { Test, TestingModule } from '@nestjs/testing';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { BlogService } from './blog.service';
import { CommentsController } from './comments.controller';

describe('CommentsController (BLG-07)', () => {
  let controller: CommentsController;
  const blogService = { updateComment: jest.fn(), deleteComment: jest.fn() };
  const user = { id: 'u1' } as AuthenticatedUser;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [CommentsController],
      providers: [{ provide: BlogService, useValue: blogService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = module.get(CommentsController);
  });

  it('edits the comment as the authenticated user', async () => {
    const comment = { id: 'c1', body: 'New' };
    blogService.updateComment.mockResolvedValue(comment);

    await expect(controller.update('c1', { body: 'New' }, user)).resolves.toBe(
      comment,
    );
    expect(blogService.updateComment).toHaveBeenCalledWith('c1', 'u1', {
      body: 'New',
    });
  });

  it('deletes the comment as the authenticated user', async () => {
    blogService.deleteComment.mockResolvedValue(undefined);

    await expect(controller.remove('c1', user)).resolves.toBeUndefined();
    expect(blogService.deleteComment).toHaveBeenCalledWith('c1', 'u1');
  });
});
