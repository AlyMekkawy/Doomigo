import { resolve } from 'node:path';

import { ConfigService } from '@nestjs/config';
import { memoryStorage, Options } from 'multer';

import { MAX_IMAGE_BYTES } from '../../config/business.constants';

// URL prefix uploaded images are served under (outside the /api prefix).
export const PUBLIC_UPLOAD_PATH = '/uploads';

// Single source of truth for the upload folder, shared by StorageService and static serving.
export const resolveUploadDir = (config: ConfigService): string =>
  resolve(process.cwd(), config.get<string>('UPLOAD_DIR') || 'uploads');

// Form field the image must be sent in.
export const IMAGE_FIELD_NAME = 'file';

// GEN-08: used by ImageFileInterceptor. Keeps the file in memory so its bytes can be
// checked before anything is written, and stops reading past 5 MB.
// Text fields sent alongside the images (e.g. a hotel profile). Bounded so a multipart
// request cannot make the server buffer an unlimited number or size of fields.
export const MAX_MULTIPART_FIELDS = 50;
export const MAX_MULTIPART_FIELD_BYTES = 256 * 1024;

export const imageUploadOptions: Options = {
  storage: memoryStorage(),
  limits: {
    fileSize: MAX_IMAGE_BYTES,
    files: 1,
    fields: MAX_MULTIPART_FIELDS,
    fieldSize: MAX_MULTIPART_FIELD_BYTES,
    parts: MAX_MULTIPART_FIELDS + 10,
  },
};
