import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';

export const INTERNAL_ERROR = 'INTERNAL_ERROR';
export const INTERNAL_ERROR_MESSAGE = 'Something went wrong on our side. Please try again.';

// Readable versions of the errors Nest raises by itself (e.g. "Cannot GET /api/x").
const READABLE: Partial<Record<number, { code: string; message: string }>> = {
  [HttpStatus.UNAUTHORIZED]: { code: 'UNAUTHENTICATED', message: 'Please log in to continue' },
  [HttpStatus.FORBIDDEN]: { code: 'FORBIDDEN', message: 'You do not have permission to do this' },
  [HttpStatus.NOT_FOUND]: { code: 'NOT_FOUND', message: 'This page or action does not exist' },
};

const hasErrorCode = (body: unknown): boolean =>
  typeof body === 'object' && body !== null && 'code' in body;

// GEN-15: every error a user can meet carries a project code and a message they can
// read. Errors the app already describes ({ statusCode, code, message }) pass through
// unchanged; 400s without a code are left to the validation envelope (GEN-02 — its
// ValidationEnvelopeFilter must be registered before this one, because Nest uses the
// first matching global filter). Unexpected errors become 500 INTERNAL_ERROR, with the
// details in the server log only.
@Catch()
export class ReadableErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(ReadableErrorFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();

    if (!(exception instanceof HttpException)) {
      this.logger.error(
        exception instanceof Error ? exception.message : String(exception),
        exception instanceof Error ? exception.stack : undefined,
      );
      response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        code: INTERNAL_ERROR,
        message: INTERNAL_ERROR_MESSAGE,
      });
      return;
    }

    const status = exception.getStatus();
    const body = exception.getResponse();
    const readable = READABLE[status];

    if (hasErrorCode(body) || status === HttpStatus.BAD_REQUEST || !readable) {
      response.status(status).json(
        typeof body === 'string' ? { statusCode: status, message: body } : body,
      );
      return;
    }

    response.status(status).json({ statusCode: status, ...readable });
  }
}
