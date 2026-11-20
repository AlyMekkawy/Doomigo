import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { EmailVerifiedGuard } from '../auth/guards/email-verified.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { BookingPoliciesController } from './booking-policies.controller';
import { PaymentsService } from './payments.service';

describe('BookingPoliciesController (PAY-02)', () => {
  let controller: BookingPoliciesController;
  const payments = { getPolicies: jest.fn(), acceptPolicies: jest.fn() };
  const user = { id: 'u1', role: Role.TRAVELER, sessionId: 's1' };
  const handler = (name: keyof BookingPoliciesController) =>
    Object.getOwnPropertyDescriptor(BookingPoliciesController.prototype, name)!
      .value as object;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [BookingPoliciesController],
      providers: [{ provide: PaymentsService, useValue: payments }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(EmailVerifiedGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = module.get(BookingPoliciesController);
  });

  it('shows the policies of the session user, never one from the request', async () => {
    payments.getPolicies.mockResolvedValue({ bookingType: 'HOTEL' });

    await controller.getPolicies('hotel', 'b1', user);

    expect(payments.getPolicies).toHaveBeenCalledWith('hotel', 'b1', 'u1');
  });

  it('needs a session and the traveler role', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, handler('getPolicies')),
    ).toEqual([JwtAuthGuard, RolesGuard]);
    expect(Reflect.getMetadata(ROLES_KEY, handler('getPolicies'))).toEqual([
      Role.TRAVELER,
    ]);
  });

  it('accepts for the session user; accepting is part of booking, so it needs a verified email (ACC-02)', async () => {
    payments.acceptPolicies.mockResolvedValue({ accepted: true });

    await controller.acceptPolicies('FLIGHT', 'b1', { accepted: true }, user);

    expect(payments.acceptPolicies).toHaveBeenCalledWith('FLIGHT', 'b1', 'u1');
    expect(
      Reflect.getMetadata(GUARDS_METADATA, handler('acceptPolicies')),
    ).toEqual([JwtAuthGuard, RolesGuard, EmailVerifiedGuard]);
    expect(Reflect.getMetadata(ROLES_KEY, handler('acceptPolicies'))).toEqual([
      Role.TRAVELER,
    ]);
  });
});
