import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';

import { CONFIRM_QUERY_PARAM, confirmationRequired } from './confirmation.errors';

// GEN-03: lets an always-destructive request through only with ?confirm=true.
// Anything else (missing, "false", "yes", "TRUE", a repeated parameter) is refused.
@Injectable()
export class ConfirmationGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (request.query[CONFIRM_QUERY_PARAM] !== 'true') throw confirmationRequired();
    return true;
  }
}
