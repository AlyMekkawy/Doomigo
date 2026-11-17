import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { EmailVerifiedGuard } from '../auth/guards/email-verified.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PaymentsController } from './payments.controller';
import { BookingType } from './payments.enums';
import { PaymentsService } from './payments.service';

describe('PaymentsController (PAY-01)', () => {
  let controller: PaymentsController;
  const payments = {
    startPayment: jest.fn(),
    retryPayment: jest.fn(),
    getForUser: jest.fn(),
  };
  const user = { id: 'u1', role: Role.TRAVELER, sessionId: 's1' };
  const handler = (name: keyof PaymentsController) =>
    Object.getOwnPropertyDescriptor(PaymentsController.prototype, name)!
      .value as object;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PaymentsController],
      providers: [{ provide: PaymentsService, useValue: payments }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(EmailVerifiedGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = module.get(PaymentsController);
  });

  it('starts a payment for the session user, never a user from the body', async () => {
    payments.startPayment.mockResolvedValue({ id: 'p1' });
    const dto = { bookingType: BookingType.HOTEL, bookingId: 'b1' };

    await expect(controller.start(dto, user)).resolves.toEqual({ id: 'p1' });
    expect(payments.startPayment).toHaveBeenCalledWith(
      BookingType.HOTEL,
      'b1',
      'u1',
    );
  });

  it('starting a payment needs a session, the traveler role and a verified email (ACC-02)', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, handler('start'))).toEqual([
      JwtAuthGuard,
      RolesGuard,
      EmailVerifiedGuard,
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, handler('start'))).toEqual([
      Role.TRAVELER,
    ]);
  });

  it('retries as the session user, with the same guards', async () => {
    payments.retryPayment.mockResolvedValue({ id: 'p2' });

    await expect(controller.retry('p1', user)).resolves.toEqual({ id: 'p2' });
    expect(payments.retryPayment).toHaveBeenCalledWith('p1', 'u1');
    expect(Reflect.getMetadata(GUARDS_METADATA, handler('retry'))).toEqual([
      JwtAuthGuard,
      RolesGuard,
      EmailVerifiedGuard,
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, handler('retry'))).toEqual([
      Role.TRAVELER,
    ]);
  });

  it('reads a payment as the session user; travelers only, like every booking route (ACC-11)', async () => {
    payments.getForUser.mockResolvedValue({ id: 'p1' });

    await expect(controller.findOne('p1', user)).resolves.toEqual({ id: 'p1' });
    expect(payments.getForUser).toHaveBeenCalledWith('p1', 'u1');
    expect(Reflect.getMetadata(GUARDS_METADATA, handler('findOne'))).toEqual([
      JwtAuthGuard,
      RolesGuard,
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, handler('findOne'))).toEqual([
      Role.TRAVELER,
    ]);
  });
});
