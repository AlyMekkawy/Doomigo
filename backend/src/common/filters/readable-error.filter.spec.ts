import {
  ArgumentsHost,
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  UnauthorizedException,
} from '@nestjs/common';

import { ReadableErrorFilter } from './readable-error.filter';

// GEN-15: every error carries a project code and a message a user can read.
describe('ReadableErrorFilter', () => {
  const filter = new ReadableErrorFilter();

  const send = (exception: unknown) => {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({ getResponse: () => ({ status }) }),
    } as unknown as ArgumentsHost;

    filter.catch(exception, host);
    return { status: status.mock.calls[0][0] as number, body: json.mock.calls[0][0] };
  };

  let logError: jest.SpyInstance;
  beforeEach(() => {
    logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => logError.mockRestore());

  it('passes an error the app already describes through unchanged', () => {
    const body = { statusCode: 409, code: 'EMAIL_TAKEN', message: 'Email is already registered' };

    expect(send(new HttpException(body, 409))).toEqual({ status: 409, body });
  });

  it('leaves 400s without a code to the validation envelope', () => {
    const exception = new BadRequestException('Unexpected token');

    expect(send(exception)).toEqual({ status: 400, body: exception.getResponse() });
  });

  it.each([
    [new UnauthorizedException(), 401, 'UNAUTHENTICATED', 'Please log in to continue'],
    [new ForbiddenException('Forbidden resource'), 403, 'FORBIDDEN', 'You do not have permission to do this'],
    [new NotFoundException('Cannot GET /api/x'), 404, 'NOT_FOUND', 'This page or action does not exist'],
  ])('rewrites a bare %s as a readable coded error', (exception, status, code, message) => {
    expect(send(exception)).toEqual({ status, body: { statusCode: status, code, message } });
  });

  it('keeps other statuses as they are', () => {
    const exception = new PayloadTooLargeException('request entity too large');

    expect(send(exception)).toEqual({
      status: HttpStatus.PAYLOAD_TOO_LARGE,
      body: exception.getResponse(),
    });
  });

  it('turns an unexpected error into 500 INTERNAL_ERROR without leaking details', () => {
    const result = send(new Error('db exploded at mongo://secret-host'));

    expect(result).toEqual({
      status: 500,
      body: {
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'Something went wrong on our side. Please try again.',
      },
    });
    expect(JSON.stringify(result.body)).not.toContain('secret-host');
    expect(logError).toHaveBeenCalledWith(
      'db exploded at mongo://secret-host',
      expect.stringContaining('Error'),
    );
  });
});
