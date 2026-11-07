import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';

import {
  BODY_FIELD,
  INVALID_JSON_MESSAGE,
  validationFailed,
} from '../validation/validation-errors';

export const UNREADABLE_REQUEST_MESSAGE = 'The request could not be read';

const hasErrorCode = (body: unknown): boolean =>
  typeof body === 'object' && body !== null && 'code' in body;

// Nest turns body-parser's SyntaxError into a bare BadRequestException(error.message);
// JSON.parse messages always name JSON.
const isJsonParseFailure = (exception: BadRequestException): boolean =>
  /\bJSON\b/.test(exception.message);

// GEN-02: some 400s never reach the ValidationPipe (malformed JSON, a badly encoded URL)
// and Nest answers them as { statusCode, message, error }. This gives them the
// VALIDATION_FAILED envelope under details.body, without echoing parser output.
// Exceptions that already carry a project error code pass through unchanged.
@Catch(BadRequestException)
export class ValidationEnvelopeFilter implements ExceptionFilter<BadRequestException> {
  catch(exception: BadRequestException, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const body = exception.getResponse();

    if (hasErrorCode(body)) {
      response.status(exception.getStatus()).json(body);
      return;
    }

    const message = isJsonParseFailure(exception)
      ? INVALID_JSON_MESSAGE
      : UNREADABLE_REQUEST_MESSAGE;
    const wrapped = validationFailed({ [BODY_FIELD]: [message] });
    response.status(wrapped.getStatus()).json(wrapped.getResponse());
  }
}
