import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { EmailVerifiedGuard } from '../auth/guards/email-verified.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { HotelBookingsController } from './hotel-bookings.controller';
import { HotelCheckoutService } from './hotel-checkout.service';

describe('HotelBookingsController', () => {
  let controller: HotelBookingsController;
  const checkout = { book: jest.fn(), getForUser: jest.fn() };
  const handler = (name: keyof HotelBookingsController) =>
    Object.getOwnPropertyDescriptor(HotelBookingsController.prototype, name)!
      .value as object;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HotelBookingsController],
      providers: [{ provide: HotelCheckoutService, useValue: checkout }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(EmailVerifiedGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<HotelBookingsController>(HotelBookingsController);
  });

  it.each(['book', 'findOne'] as const)(
    '%s needs a session and the traveler role',
    (name) => {
      expect(Reflect.getMetadata(GUARDS_METADATA, handler(name))).toEqual(
        expect.arrayContaining([JwtAuthGuard, RolesGuard]),
      );
      expect(Reflect.getMetadata(ROLES_KEY, handler(name))).toEqual([
        Role.TRAVELER,
      ]);
    },
  );

  it('booking (proceeding to payment) needs a verified email (ACC-02)', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, handler('book'))).toEqual([
      JwtAuthGuard,
      RolesGuard,
      EmailVerifiedGuard,
    ]);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('books for the signed-in user (HTL-16)', async () => {
    const dto = {
      hotelId: '507f1f77bcf86cd799439011',
      checkInDate: '2099-01-01',
      checkOutDate: '2099-01-03',
      rooms: [{ roomId: '507f1f77bcf86cd799439012', adults: 1 }],
    };
    checkout.book.mockResolvedValue({ id: 'r1' });

    await expect(
      controller.book(dto, { id: 'user-1' } as never),
    ).resolves.toEqual({ id: 'r1' });
    expect(checkout.book).toHaveBeenCalledWith('user-1', dto);
  });

  it("reads only the signed-in user's reservation (ACC-11)", async () => {
    checkout.getForUser.mockResolvedValue({ id: 'r1' });

    await controller.findOne('r1', { id: 'user-1' } as never);

    expect(checkout.getForUser).toHaveBeenCalledWith('user-1', 'r1');
  });
});
