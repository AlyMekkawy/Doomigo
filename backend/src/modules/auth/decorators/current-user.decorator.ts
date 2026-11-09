import { ExecutionContext, createParamDecorator } from '@nestjs/common';

import type {
  AuthenticatedRequest,
  AuthenticatedUser,
} from '../guards/jwt-auth.guard';

// The user attached by JwtAuthGuard. Only valid on guarded routes.
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser =>
    context.switchToHttp().getRequest<AuthenticatedRequest>().user,
);
