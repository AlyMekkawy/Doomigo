import {
  BadRequestException,
  INestApplication,
  ValidationError,
  ValidationPipe,
} from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { resolve } from 'node:path';

import { UPLOADS_ROUTE, getUploadDir } from './config/business.constants';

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
export const configureApp = (app: INestApplication): void => {
  app.setGlobalPrefix('api');
  // Session tokens arrive only as httpOnly cookies.
  app.use(cookieParser());
  app.useGlobalPipes(createValidationPipe());
  (app as NestExpressApplication).useStaticAssets(resolve(getUploadDir()), {
    prefix: UPLOADS_ROUTE,
    index: false,
  });
};
