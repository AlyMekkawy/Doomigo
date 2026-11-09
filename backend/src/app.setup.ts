import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  ValidationError,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import type { Response } from 'express';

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

// BLG-01: a 50 000-character post body can take up to ~200 KB of UTF-8 (e.g. Arabic text),
// above the 100 KB Express default.
export const JSON_BODY_LIMIT = '1mb';

export interface ErrorBody {
  statusCode: number;
  code: string;
  message: string | string[];
  details?: unknown;
}

// Code used when an error carries only an HTTP status (framework errors, unknown routes).
const CODE_BY_STATUS: Record<number, string> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  429: 'TOO_MANY_REQUESTS',
};

const INTERNAL_ERROR: ErrorBody = {
  statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
  code: 'INTERNAL_ERROR',
  message: 'Something went wrong. Please try again later.',
};

// Turns anything thrown into the API's error envelope { statusCode, code, message, details? }.
// Errors that already carry a code pass through unchanged. Unexpected errors become a generic
// 500 whose details are only logged, never sent to the client.
export const toErrorBody = (exception: unknown): ErrorBody => {
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const response = exception.getResponse();
    if (typeof response === 'object' && response !== null && 'code' in response) {
      return { ...(response as ErrorBody), statusCode: status };
    }
    if (status >= 500) return INTERNAL_ERROR;
    const message =
      typeof response === 'string'
        ? response
        : ((response as { message?: string | string[] }).message ?? exception.message);
    // A 400 without a code comes from the framework (e.g. an unreadable JSON body); it is
    // reported like any other validation error, on the body.
    if (status === HttpStatus.BAD_REQUEST) {
      const reason = [message].flat().join('; ');
      return {
        statusCode: status,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: {
          body: [/json/i.test(reason) ? 'The request body is not valid JSON' : reason],
        },
      };
    }
    return {
      statusCode: status,
      code: CODE_BY_STATUS[status] ?? 'REQUEST_FAILED',
      message,
    };
  }

  // Errors raised before routing, e.g. by the JSON body parser (they carry status and type).
  const raw = exception as { status?: unknown; type?: unknown } | null;
  const status = typeof raw?.status === 'number' ? raw.status : undefined;
  if (status !== undefined && status >= 400 && status < 500) {
    if (raw?.type === 'entity.parse.failed') {
      return {
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: { body: ['The request body is not valid JSON'] },
      };
    }
    if (status === HttpStatus.PAYLOAD_TOO_LARGE) {
      return {
        statusCode: status,
        code: 'PAYLOAD_TOO_LARGE',
        message: `The request body is larger than ${JSON_BODY_LIMIT}`,
      };
    }
    return {
      statusCode: status,
      code: CODE_BY_STATUS[status] ?? 'REQUEST_FAILED',
      message: 'The request could not be processed',
    };
  }

  return INTERNAL_ERROR;
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const body = toErrorBody(exception);
    if (body.statusCode >= 500) {
      this.logger.error(
        exception instanceof Error ? exception.message : String(exception),
        exception instanceof Error ? exception.stack : undefined,
      );
    }
    if (res.headersSent) return;
    res.status(body.statusCode).json(body);
  }
}

// Shared by main.ts and the e2e tests so both run the same HTTP configuration.
export const configureApp = (app: NestExpressApplication): void => {
  app.setGlobalPrefix('api');
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
  app.useBodyParser('urlencoded', { limit: JSON_BODY_LIMIT, extended: true });
  // Session tokens arrive only as httpOnly cookies.
  app.use(cookieParser());
  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());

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
