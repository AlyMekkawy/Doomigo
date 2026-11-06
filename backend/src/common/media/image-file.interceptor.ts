import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import multer, { MulterError } from 'multer';
import { Observable } from 'rxjs';

import { imageTooLarge, invalidFile } from './media.errors';
import { IMAGE_FIELD_NAME, imageUploadOptions } from './media.config';

// Maps Multer's error codes (stable, unlike its messages) to the project's error format.
const toUploadException = (error: unknown) => {
  if (!(error instanceof MulterError)) {
    // With memory storage, the only other failures come from parsing a malformed request body.
    return invalidFile(
      'The upload could not be read; send it as multipart/form-data',
    );
  }
  switch (error.code) {
    case 'LIMIT_FILE_SIZE':
      return imageTooLarge();
    case 'LIMIT_FILE_COUNT':
      return invalidFile('Upload one image at a time');
    case 'LIMIT_UNEXPECTED_FILE':
      return invalidFile(
        `Send exactly one image in the form field "${IMAGE_FIELD_NAME}"`,
      );
    default:
      return invalidFile(error.message);
  }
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
    const http = context.switchToHttp();
    await new Promise<void>((resolve, reject) => {
      this.upload(
        http.getRequest<Request>(),
        http.getResponse<Response>(),
        (error: unknown) =>
          error ? reject(toUploadException(error)) : resolve(),
      );
    });
    return next.handle();
  }
}
