import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';

import { AllExceptionsFilter, toErrorBody } from './app.setup';

describe('toErrorBody (API error envelope)', () => {
  it('passes errors that already carry a code through unchanged', () => {
    const error = new ConflictException({
      statusCode: 409,
      code: 'EMAIL_TAKEN',
      message: 'Email taken',
      details: { email: ['Email taken'] },
    });

    expect(toErrorBody(error)).toEqual({
      statusCode: 409,
      code: 'EMAIL_TAKEN',
      message: 'Email taken',
      details: { email: ['Email taken'] },
    });
  });

  it.each([
    [new NotFoundException('Cannot GET /api/x'), 404, 'NOT_FOUND'],
    [new ForbiddenException(), 403, 'FORBIDDEN'],
    [new PayloadTooLargeException(), 413, 'PAYLOAD_TOO_LARGE'],
    [new HttpException('teapot', 418), 418, 'REQUEST_FAILED'],
  ])('gives a framework %s a code from its status', (error, status, code) => {
    expect(toErrorBody(error)).toEqual(
      expect.objectContaining({ statusCode: status, code }),
    );
  });

  it('reports a framework 400 as a validation error on the body', () => {
    expect(toErrorBody(new HttpException('Unexpected end of JSON input', 400))).toEqual({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      details: { body: ['The request body is not valid JSON'] },
    });
  });

  it('maps raw body-parser errors by their status and type', () => {
    expect(toErrorBody({ status: 400, type: 'entity.parse.failed' })).toEqual(
      expect.objectContaining({ statusCode: 400, code: 'VALIDATION_FAILED' }),
    );
    expect(toErrorBody({ status: 413, type: 'entity.too.large' })).toEqual(
      expect.objectContaining({ statusCode: 413, code: 'PAYLOAD_TOO_LARGE' }),
    );
  });

  it.each([
    ['a plain Error', new Error('E11000 duplicate key { email: "x@y.z" }')],
    ['a Mongoose-like validation error', Object.assign(new Error('passwordHash: required'), { name: 'ValidationError' })],
    ['a 500 HttpException', new HttpException('db host 10.0.0.5 unreachable', 500)],
    ['a thrown string', 'boom'],
  ])('hides %s behind a generic 500 INTERNAL_ERROR', (_name, error) => {
    const body = toErrorBody(error);

    expect(body).toEqual({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: expect.any(String),
    });
    expect(JSON.stringify(body)).not.toMatch(/E11000|passwordHash|10\.0\.0\.5|boom/);
  });
});

describe('AllExceptionsFilter', () => {
  const hostFor = (res: object) =>
    ({ switchToHttp: () => ({ getResponse: () => res }) }) as never;

  it('sends the envelope with its status, and logs only server errors', () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const json = jest.fn();
    const res = { headersSent: false, status: jest.fn(() => ({ json })) };
    const filter = new AllExceptionsFilter();

    filter.catch(new NotFoundException(), hostFor(res));
    expect(res.status).toHaveBeenCalledWith(404);
    expect(logged).not.toHaveBeenCalled();

    filter.catch(new Error('secret detail'), hostFor(res));
    expect(res.status).toHaveBeenLastCalledWith(500);
    expect(json).toHaveBeenLastCalledWith(
      expect.objectContaining({ code: 'INTERNAL_ERROR' }),
    );
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });

  it('does not write a second response once headers were sent', () => {
    const res = { headersSent: true, status: jest.fn() };

    new AllExceptionsFilter().catch(new NotFoundException(), hostFor(res));

    expect(res.status).not.toHaveBeenCalled();
  });
});
