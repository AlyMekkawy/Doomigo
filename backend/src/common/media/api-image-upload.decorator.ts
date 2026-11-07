import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiPayloadTooLargeResponse,
} from '@nestjs/swagger';

import { ValidationErrorResponse } from '../validation/validation-error.response';
import { MAX_IMAGE_BYTES } from '../../config/business.constants';
import { IMAGE_FIELD_NAME } from './media.config';

const MAX_MB = MAX_IMAGE_BYTES / (1024 * 1024);

// GEN-08: shows a file picker for the image field in Swagger UI and documents the upload errors.
export const ApiImageUpload = () =>
  applyDecorators(
    ApiConsumes('multipart/form-data'),
    ApiBody({
      schema: {
        type: 'object',
        required: [IMAGE_FIELD_NAME],
        properties: {
          [IMAGE_FIELD_NAME]: {
            type: 'string',
            format: 'binary',
            description: `JPG or PNG, at most ${MAX_MB} MB`,
          },
        },
      },
    }),
    ApiBadRequestResponse({
      type: ValidationErrorResponse,
      description:
        'VALIDATION_FAILED: file missing or not a JPG/PNG (details.file). IMAGE_LIMIT_REACHED: the entity already has the maximum number of images.',
    }),
    ApiPayloadTooLargeResponse({
      description: `The file is larger than ${MAX_MB} MB.`,
    }),
  );
