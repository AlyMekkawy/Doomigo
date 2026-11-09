import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  Type,
  mixin,
} from '@nestjs/common';
import type { Request, RequestHandler, Response } from 'express';
import multer, { MulterError } from 'multer';
import { Observable } from 'rxjs';

import { imageTooLarge, invalidFile } from './media.errors';
import { IMAGE_FIELD_NAME, imageUploadOptions } from './media.config';

// Maps Multer's error codes (stable, unlike its messages) to the project's error format.
const toUploadException = (error: unknown, field: string, maxFiles: number) => {
  if (!(error instanceof MulterError)) {
    // With memory storage, the only other failures come from parsing a malformed request body.
    return invalidFile(
      'The upload could not be read; send it as multipart/form-data',
      field,
    );
  }
  switch (error.code) {
    case 'LIMIT_FILE_SIZE':
      return imageTooLarge();
    case 'LIMIT_FILE_COUNT':
      return invalidFile(
        maxFiles === 1
          ? 'Upload one image at a time'
          : `Upload at most ${maxFiles} images at a time`,
        field,
      );
    case 'LIMIT_UNEXPECTED_FILE':
      return invalidFile(
        maxFiles === 1
          ? `Send exactly one image in the form field "${field}"`
          : `Send at most ${maxFiles} images, all in the form field "${field}"`,
        field,
      );
    case 'LIMIT_FIELD_COUNT':
    case 'LIMIT_PART_COUNT':
      return invalidFile('The form has too many fields', 'body');
    case 'LIMIT_FIELD_VALUE':
      return invalidFile(
        `Form field "${error.field ?? ''}" is too long`,
        error.field ?? 'body',
      );
    default:
      return invalidFile(error.message, field);
  }
};

const runUpload = (
  upload: RequestHandler,
  context: ExecutionContext,
  field: string,
  maxFiles: number,
): Promise<void> => {
  const http = context.switchToHttp();
  return new Promise<void>((resolve, reject) => {
    upload(http.getRequest<Request>(), http.getResponse<Response>(), (error: unknown) =>
      error ? reject(toUploadException(error, field, maxFiles)) : resolve(),
    );
  });
};

// GEN-08: replaces FileInterceptor('file', ...) so upload errors match the rest of the API.
// Leaves the parsed file on req.file for @UploadedFile().
@Injectable()
export class ImageFileInterceptor implements NestInterceptor {
  private readonly upload = multer(imageUploadOptions).single(IMAGE_FIELD_NAME);

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    await runUpload(this.upload, context, IMAGE_FIELD_NAME, 1);
    return next.handle();
  }
}

// GEN-08: the same, for routes that take up to `maxCount` images in one form field
// (for example a hotel profile sent with its photos). Leaves them on req.files for
// @UploadedFiles(). Requests that are not multipart pass through untouched.
export const ImageFilesInterceptor = (
  field: string,
  maxCount: number,
): Type<NestInterceptor> => {
  @Injectable()
  class MixinImageFilesInterceptor implements NestInterceptor {
    private readonly upload = multer({
      ...imageUploadOptions,
      limits: { ...imageUploadOptions.limits, files: maxCount },
    }).array(field, maxCount);

    async intercept(
      context: ExecutionContext,
      next: CallHandler,
    ): Promise<Observable<unknown>> {
      await runUpload(this.upload, context, field, maxCount);
      return next.handle();
    }
  }
  return mixin(MixinImageFilesInterceptor);
};
