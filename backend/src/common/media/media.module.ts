import { Module } from '@nestjs/common';

import { ImageUploadService } from './image-upload.service';
import { StorageService } from './storage.service';

/*
 * GEN-08: shared image upload. To add an upload route, import MediaModule in your feature
 * module, inject ImageUploadService, and write:
 *
 *   import { UploadedFile } from '@nestjs/common';
 *   import { ImageUpload } from '../../common/media/image-upload.decorator';
 *
 *   @Post(':id/images')
 *   @ImageUpload()   // parses the "file" field + Swagger file picker + project-format errors
 *   async addImage(@Param('id') id: string, @UploadedFile() file?: Express.Multer.File) {
 *     const post = await this.postsService.findOwnedOrThrow(id, user);   // your own checks
 *     const image = await this.imageUploadService.processUpload(file, post.images.length);
 *     return this.postsService.pushImage(id, image);                       // $push { images: image }
 *   }
 *
 * Airline logo: processUpload(file, airline.logo ? 1 : 0, 1).
 * When an image is removed, also call StorageService.delete(image.storageKey).
 * Use @ImageUpload() rather than FileInterceptor: Nest's interceptor returns Multer errors
 * (too large, wrong field) in its default format instead of the project's.
 */
@Module({
  providers: [StorageService, ImageUploadService],
  exports: [StorageService, ImageUploadService],
})
export class MediaModule {}
