import { BadRequestException, ExecutionContext } from '@nestjs/common';

import { ConfirmationGuard } from './confirmation.guard';

// GEN-03: always-destructive routes run only with ?confirm=true.
describe('ConfirmationGuard', () => {
  const guard = new ConfirmationGuard();
  const contextWith = (query: Record<string, unknown>) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ query }) }),
    }) as unknown as ExecutionContext;

  it('lets a confirmed request through', () => {
    expect(guard.canActivate(contextWith({ confirm: 'true' }))).toBe(true);
  });

  it.each([
    ['missing', {}],
    ['false', { confirm: 'false' }],
    ['another word', { confirm: 'yes' }],
    ['different case', { confirm: 'TRUE' }],
    ['empty', { confirm: '' }],
    ['repeated', { confirm: ['true', 'true'] }],
  ])('refuses a request with confirm %s', (_label, query) => {
    let caught: unknown;
    try {
      guard.canActivate(contextWith(query));
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BadRequestException);
    expect((caught as BadRequestException).getResponse()).toEqual({
      statusCode: 400,
      code: 'CONFIRMATION_REQUIRED',
      message: expect.stringContaining('confirm=true'),
    });
  });
});
