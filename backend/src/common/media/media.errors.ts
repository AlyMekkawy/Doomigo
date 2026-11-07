import {
  BadRequestException,
  HttpStatus,
  PayloadTooLargeException,
} from '@nestjs/common';

import { MAX_IMAGE_BYTES } from '../../config/business.constants';

// Field-level problems use the same shape as the global ValidationPipe.
// `field` is the form field the file came in ("file" for single uploads).
export const invalidFile = (message: string, field = 'file') =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    details: { [field]: [message] },
  });

export const fileMissing = () => invalidFile('An image file is required');

export const unsupportedImageType = (field = 'file') =>
  invalidFile('Only JPG or PNG images are allowed', field);

export const imageLimitReached = (max: number) =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'IMAGE_LIMIT_REACHED',
    message: `At most ${max} ${max === 1 ? 'image is' : 'images are'} allowed; delete one before uploading another`,
  });

export const imageTooLarge = () =>
  new PayloadTooLargeException({
    statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
    code: 'FILE_TOO_LARGE',
    message: `Images must be at most ${MAX_IMAGE_BYTES / (1024 * 1024)} MB`,
  });
