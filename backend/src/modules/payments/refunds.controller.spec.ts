import { GUARDS_METADATA } from '@nestjs/common/constants';

import { Role } from '../../common/enums/shared.enums';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { RefundsController } from './refunds.controller';
import type { RefundsService } from './refunds.service';

describe('RefundsController (PAY-03)', () => {
  const refunds = { getForUser: jest.fn() };
  const controller = new RefundsController(
    refunds as unknown as RefundsService,
  );
  const user = { id: 'u1', role: Role.TRAVELER } as AuthenticatedUser;
  const handler = Object.getOwnPropertyDescriptor(
    RefundsController.prototype,
    'findOne',
  )!.value as object;

  it("GET /refunds/:id reads the caller's own refund, travelers only (ACC-11)", async () => {
    refunds.getForUser.mockResolvedValue({ id: 'r1' });

    await expect(controller.findOne('r1', user)).resolves.toEqual({ id: 'r1' });
    expect(refunds.getForUser).toHaveBeenCalledWith('r1', 'u1');
    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([
      JwtAuthGuard,
      RolesGuard,
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual([Role.TRAVELER]);
  });
});
