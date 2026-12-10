import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { BlogImagesController } from './blog-images.controller';
import { BlogImagesService } from './blog-images.service';

describe('BlogImagesController (BLG-10)', () => {
  let controller: BlogImagesController;
  const blogImagesService = { addImage: jest.fn(), removeImage: jest.fn() };
  const user = { id: 'user-id', role: Role.TRAVELER, sessionId: 'session-id' };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [BlogImagesController],
      providers: [{ provide: BlogImagesService, useValue: blogImagesService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(BlogImagesController);
  });

  it('requires a traveler login for both routes', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, BlogImagesController)).toEqual([
      JwtAuthGuard,
      RolesGuard,
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, BlogImagesController)).toEqual([
      Role.TRAVELER,
    ]);
  });

  it('attaches the uploaded file for the signed-in user', async () => {
    const view = { id: 'post-id' };
    blogImagesService.addImage.mockResolvedValue(view);
    const file = { buffer: Buffer.from('x') } as Express.Multer.File;

    await expect(controller.addImage('post-id', user, file)).resolves.toBe(
      view,
    );
    expect(blogImagesService.addImage).toHaveBeenCalledWith(
      'user-id',
      'post-id',
      file,
    );
  });

  it('removes an image for the signed-in user', async () => {
    const view = { id: 'post-id' };
    blogImagesService.removeImage.mockResolvedValue(view);

    await expect(
      controller.removeImage('post-id', 'image-id', user),
    ).resolves.toBe(view);
    expect(blogImagesService.removeImage).toHaveBeenCalledWith(
      'user-id',
      'post-id',
      'image-id',
    );
  });
});
