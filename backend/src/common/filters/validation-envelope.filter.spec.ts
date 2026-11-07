import { ArgumentsHost, BadRequestException } from '@nestjs/common';

import {
  INVALID_JSON_MESSAGE,
  validationFailed,
} from '../validation/validation-errors';
import {
  UNREADABLE_REQUEST_MESSAGE,
  ValidationEnvelopeFilter,
} from './validation-envelope.filter';

// GEN-02: 400s raised outside the ValidationPipe still use the field-keyed envelope.
describe('ValidationEnvelopeFilter', () => {
  const filter = new ValidationEnvelopeFilter();

  const send = (exception: BadRequestException) => {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({ getResponse: () => ({ status }) }),
    } as unknown as ArgumentsHost;

    filter.catch(exception, host);
    return { status: status.mock.calls[0][0] as number, body: json.mock.calls[0][0] };
  };

  it('passes an exception that already has a project error code through unchanged', () => {
    const exception = validationFailed({ email: ['Enter a valid email address'] });

    expect(send(exception)).toEqual({ status: 400, body: exception.getResponse() });
  });

  it('keeps other project error codes such as IMAGE_LIMIT_REACHED', () => {
    const body = { statusCode: 400, code: 'IMAGE_LIMIT_REACHED', message: 'Too many' };

    expect(send(new BadRequestException(body))).toEqual({ status: 400, body });
  });

  it('turns a JSON parse failure into details.body without the parser text', () => {
    const result = send(
      new BadRequestException(
        "Expected property name or '}' in JSON at position 1 (line 1 column 2)",
      ),
    );

    expect(result).toEqual({
      status: 400,
      body: {
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: { body: [INVALID_JSON_MESSAGE] },
      },
    });
  });

  it('gives any other bare 400 a generic message under details.body', () => {
    const result = send(new BadRequestException('Failed to decode param %FF'));

    expect(result.body).toEqual(
      expect.objectContaining({
        code: 'VALIDATION_FAILED',
        details: { body: [UNREADABLE_REQUEST_MESSAGE] },
      }),
    );
  });
});
