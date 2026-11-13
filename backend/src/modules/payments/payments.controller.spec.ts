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
  const service = {
    startPayment: jest.fn(),
    retryPayment: jest.fn(),
    handleWebhook: jest.fn(),
  };
  const handler = (name: keyof PaymentsController) =>
    Object.getOwnPropertyDescriptor(PaymentsController.prototype, name)!
      .value as object;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PaymentsController],
      providers: [{ provide: PaymentsService, useValue: service }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(EmailVerifiedGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<PaymentsController>(PaymentsController);
  });

  it.each(['start', 'retry'] as const)(
    '%s needs a session, the traveler role and a verified email (ACC-02)',
    (name) => {
      expect(Reflect.getMetadata(GUARDS_METADATA, handler(name))).toEqual([
        JwtAuthGuard,
        RolesGuard,
        EmailVerifiedGuard,
      ]);
      expect(Reflect.getMetadata(ROLES_KEY, handler(name))).toEqual([
        Role.TRAVELER,
      ]);
    },
  );

  it('the webhook has no session guard: Stripe authenticates by signature', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, handler('webhook')),
    ).toBeUndefined();
  });

  it('starts a payment for the signed-in user', async () => {
    service.startPayment.mockResolvedValue({ paymentId: 'p1' });

    await controller.start(
      { bookingType: BookingType.HOTEL, bookingId: 'b1' },
      { id: 'user-1' } as never,
    );

    expect(service.startPayment).toHaveBeenCalledWith(
      BookingType.HOTEL,
      'b1',
      'user-1',
    );
  });

  it('retries for the signed-in user', async () => {
    await controller.retry('p1', { id: 'user-1' } as never);

    expect(service.retryPayment).toHaveBeenCalledWith('p1', 'user-1');
  });

  it('passes the raw body and the signature header to the service', async () => {
    const rawBody = Buffer.from('{}');

    await controller.webhook({ rawBody } as never, 't=1,v1=abc');

    expect(service.handleWebhook).toHaveBeenCalledWith(rawBody, 't=1,v1=abc');
  });
});
