import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { EmailVerifiedGuard } from '../auth/guards/email-verified.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { FlightBookingsController } from './flight-bookings.controller';
import { FlightCheckoutService } from './flight-checkout.service';

describe('FlightBookingsController (FLT-19, FLT-21, FLT-22)', () => {
  let controller: FlightBookingsController;
  const checkout = {
    summary: jest.fn(),
    book: jest.fn(),
    getForUser: jest.fn(),
  };
  const user = { id: 'u1', role: Role.TRAVELER, sessionId: 's1' };
  const handler = (name: keyof FlightBookingsController) =>
    Object.getOwnPropertyDescriptor(FlightBookingsController.prototype, name)!
      .value as object;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [FlightBookingsController],
      providers: [{ provide: FlightCheckoutService, useValue: checkout }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(EmailVerifiedGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = module.get(FlightBookingsController);
  });

  it('passes the summary request to the service, without a user (nothing is written)', async () => {
    checkout.summary.mockResolvedValue({ price: { totalMinor: 1 } });
    const dto = { tripType: 'ONE_WAY' } as never;

    await expect(controller.summary(dto)).resolves.toEqual({
      price: { totalMinor: 1 },
    });
    expect(checkout.summary).toHaveBeenCalledWith(dto);
  });

  it('books for the session user, never a user from the body', async () => {
    checkout.book.mockResolvedValue({ id: 'b1' });
    const dto = { tripType: 'ONE_WAY', userId: 'someone-else' } as never;

    await controller.book(dto, user);

    expect(checkout.book).toHaveBeenCalledWith('u1', dto);
  });

  it('reads a booking as the session user (ACC-11)', async () => {
    checkout.getForUser.mockResolvedValue({ id: 'b1' });

    await controller.findOne('b1', user);

    expect(checkout.getForUser).toHaveBeenCalledWith('u1', 'b1');
  });

  describe('guards', () => {
    it.each(['summary', 'book', 'findOne'] as const)(
      '%s needs a session and the traveler role',
      (name) => {
        const guards = Reflect.getMetadata(GUARDS_METADATA, handler(name));
        expect(guards).toEqual(
          expect.arrayContaining([JwtAuthGuard, RolesGuard]),
        );
        expect(Reflect.getMetadata(ROLES_KEY, handler(name))).toEqual([
          Role.TRAVELER,
        ]);
      },
    );

    it('only booking (proceeding to payment) needs a verified email (ACC-02)', () => {
      expect(Reflect.getMetadata(GUARDS_METADATA, handler('book'))).toEqual([
        JwtAuthGuard,
        RolesGuard,
        EmailVerifiedGuard,
      ]);
      expect(
        Reflect.getMetadata(GUARDS_METADATA, handler('summary')),
      ).not.toContain(EmailVerifiedGuard);
    });
  });
});
