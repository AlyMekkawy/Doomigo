import { applyDecorators, UseInterceptors } from '@nestjs/common';

import { ApiImageUpload } from './api-image-upload.decorator';
import { ImageFileInterceptor } from './image-file.interceptor';

// GEN-08: the one decorator an upload route needs: parses the "file" field and documents it in Swagger.
export const ImageUpload = () =>
  applyDecorators(UseInterceptors(ImageFileInterceptor), ApiImageUpload());
