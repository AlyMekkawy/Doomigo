import { BadRequestException, HttpStatus } from '@nestjs/common';

// GEN-03: destructive requests (delete, cancel) must be confirmed by the client.
export const CONFIRM_QUERY_PARAM = 'confirm';
export const CONFIRMATION_REQUIRED = 'CONFIRMATION_REQUIRED';

export const confirmationRequired = () =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: CONFIRMATION_REQUIRED,
    message: `This action cannot be undone; repeat the request with ${CONFIRM_QUERY_PARAM}=true to confirm it`,
  });
