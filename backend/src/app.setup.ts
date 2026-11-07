import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';

import { ValidationEnvelopeFilter } from './common/filters/validation-envelope.filter';
import {
  PUBLIC_UPLOAD_PATH,
  resolveUploadDir,
} from './common/media/media.config';
import { createValidationPipe } from './common/validation/validation-errors';

// Shared by main.ts and the e2e tests so both run the same HTTP configuration.
export const configureApp = (app: NestExpressApplication): void => {
  app.setGlobalPrefix('api');
  // Session tokens arrive only as httpOnly cookies.
  app.use(cookieParser());
  app.useGlobalPipes(createValidationPipe());
  // GEN-02: 400s raised outside the pipe (e.g. malformed JSON) get the same envelope.
  app.useGlobalFilters(new ValidationEnvelopeFilter());

  // GEN-08: uploaded images are public files served by URL (not under /api).
  app.useStaticAssets(resolveUploadDir(app.get(ConfigService)), {
    prefix: PUBLIC_UPLOAD_PATH,
    index: false,
    dotfiles: 'deny',
    setHeaders: (res) => {
      // Browsers must trust the stored type, never guess one from the bytes.
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  });
};
