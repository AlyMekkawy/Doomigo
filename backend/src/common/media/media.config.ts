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
export const imageUploadOptions: Options = {
  storage: memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
};
