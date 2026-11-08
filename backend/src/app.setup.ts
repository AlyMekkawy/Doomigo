import {
  BadRequestException,
  ValidationError,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';

import { ReadableErrorFilter } from './common/filters/readable-error.filter';
import {
  PUBLIC_UPLOAD_PATH,
  resolveUploadDir,
} from './common/media/media.config';

export type FieldErrors = Record<string, string[]>;

// Flattens class-validator errors into { 'field' | 'parent.child': [messages] }.
export const toFieldErrors = (
  errors: ValidationError[],
  parentPath = '',
  result: FieldErrors = {},
): FieldErrors => {
  for (const error of errors) {
    const path = parentPath ? `${parentPath}.${error.property}` : error.property;
    if (error.constraints) {
      result[path] = [
        ...(result[path] ?? []),
        ...Object.values(error.constraints),
      ];
    }
    if (error.children?.length) {
      toFieldErrors(error.children, path, result);
    }
  }
  return result;
};

export const createValidationPipe = (): ValidationPipe =>
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    exceptionFactory: (errors) =>
      new BadRequestException({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: toFieldErrors(errors),
      }),
  });

// Shared by main.ts and the e2e tests so both run the same HTTP configuration.
export const configureApp = (app: NestExpressApplication): void => {
  app.setGlobalPrefix('api');
  // Session tokens arrive only as httpOnly cookies.
  app.use(cookieParser());
  app.useGlobalPipes(createValidationPipe());
  // GEN-15: every error carries a code and a message a user can read.
  app.useGlobalFilters(new ReadableErrorFilter());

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
