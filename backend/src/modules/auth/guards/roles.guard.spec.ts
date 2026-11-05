import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { Role } from '../../../common/enums/shared.enums';
import { RolesGuard } from './roles.guard';

describe('RolesGuard', () => {
  const reflector = { getAllAndOverride: jest.fn() };
  const guard = new RolesGuard(reflector as unknown as Reflector);

  const context = (user?: { role: Role }) =>
    ({
      getHandler: () => undefined,
      getClass: () => undefined,
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    }) as unknown as ExecutionContext;

  beforeEach(() => jest.resetAllMocks());

  it('allows routes without @Roles', () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);
    expect(guard.canActivate(context())).toBe(true);
  });

  it('allows a user with a required role', () => {
    reflector.getAllAndOverride.mockReturnValue([Role.ADMIN]);
    expect(guard.canActivate(context({ role: Role.ADMIN }))).toBe(true);
  });

  it.each([Role.TRAVELER, Role.AIRLINE_MODERATOR, Role.HOTEL_MODERATOR])(
    'forbids a %s from an admin-only route',
    (role) => {
      reflector.getAllAndOverride.mockReturnValue([Role.ADMIN]);
      expect(() => guard.canActivate(context({ role }))).toThrow(ForbiddenException);
    },
  );

  it('rejects an unauthenticated request', () => {
    reflector.getAllAndOverride.mockReturnValue([Role.ADMIN]);
    expect(() => guard.canActivate(context())).toThrow(UnauthorizedException);
  });
});
