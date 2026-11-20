import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { EmailVerifiedGuard } from '../auth/guards/email-verified.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { HotelBookingsController } from './hotel-bookings.controller';
import { HotelBookingGroup } from './hotel-bookings.enums';
import { HotelBookingsService } from './hotel-bookings.service';
import { HotelCheckoutService } from './hotel-checkout.service';

describe('HotelBookingsController', () => {
  let controller: HotelBookingsController;
  const checkout = {
    book: jest.fn(),
    getForUser: jest.fn(),
    getForAdmin: jest.fn(),
    listForUser: jest.fn(),
    getCancellationQuote: jest.fn(),
    cancelByUser: jest.fn(),
  };
  const hotelBookings = { createReview: jest.fn() };
  const handler = (name: keyof HotelBookingsController) =>
    Object.getOwnPropertyDescriptor(HotelBookingsController.prototype, name)!
      .value as object;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HotelBookingsController],
      providers: [
        { provide: HotelCheckoutService, useValue: checkout },
        { provide: HotelBookingsService, useValue: hotelBookings },
      ],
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

  it.each(['book', 'list', 'review', 'cancellationQuote', 'cancel'] as const)(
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

  it('findOne needs a session and the traveler or admin role (ACC-11)', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, handler('findOne'))).toEqual(
      expect.arrayContaining([JwtAuthGuard, RolesGuard]),
    );
    expect(Reflect.getMetadata(ROLES_KEY, handler('findOne'))).toEqual([
      Role.TRAVELER,
      Role.ADMIN,
    ]);
  });

  it('booking (proceeding to payment) needs a verified email (ACC-02)', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, handler('book'))).toEqual([
      JwtAuthGuard,
      RolesGuard,
      EmailVerifiedGuard,
    ]);
  });

  it.each([
    'findOne',
    'list',
    'review',
    'cancellationQuote',
    'cancel',
  ] as const)('%s does not need a verified email', (name) => {
    expect(Reflect.getMetadata(GUARDS_METADATA, handler(name))).toEqual([
      JwtAuthGuard,
      RolesGuard,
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

    await controller.findOne('r1', {
      id: 'user-1',
      role: Role.TRAVELER,
    } as never);

    expect(checkout.getForUser).toHaveBeenCalledWith('user-1', 'r1');
    expect(checkout.getForAdmin).not.toHaveBeenCalled();
  });

  it('lets an admin open any reservation, read only (ACC-11, ACC-17)', async () => {
    checkout.getForAdmin.mockResolvedValue({ id: 'r1' });

    await expect(
      controller.findOne('r1', { id: 'admin-1', role: Role.ADMIN } as never),
    ).resolves.toEqual({ id: 'r1' });
    expect(checkout.getForAdmin).toHaveBeenCalledWith('r1');
    expect(checkout.getForUser).not.toHaveBeenCalled();
  });

  it("lists one group of the signed-in user's reservations (HTL-20)", async () => {
    const page = { items: [], page: 2, limit: 5, total: 0 };
    checkout.listForUser.mockResolvedValue(page);
    const query = { group: HotelBookingGroup.PAST, page: 2, limit: 5 };

    await expect(
      controller.list(query, { id: 'user-1' } as never),
    ).resolves.toBe(page);
    expect(checkout.listForUser).toHaveBeenCalledWith('user-1', query);
  });

  it("reviews the signed-in user's own reservation (HTL-23)", async () => {
    const dto = { rating: 4, text: 'Lovely' };
    hotelBookings.createReview.mockResolvedValue({ id: 'v1' });

    await expect(
      controller.review('r1', dto, { id: 'user-1' } as never),
    ).resolves.toEqual({ id: 'v1' });
    expect(hotelBookings.createReview).toHaveBeenCalledWith(
      'user-1',
      'r1',
      dto,
    );
  });

  it("quotes the cancellation of the signed-in user's own reservation (HTL-21)", async () => {
    checkout.getCancellationQuote.mockResolvedValue({ refundMinor: 500 });

    await expect(
      controller.cancellationQuote('r1', { id: 'user-1' } as never),
    ).resolves.toEqual({ refundMinor: 500 });
    expect(checkout.getCancellationQuote).toHaveBeenCalledWith('user-1', 'r1');
  });

  it('cancels for the signed-in user with the refund they were shown (HTL-21)', async () => {
    checkout.cancelByUser.mockResolvedValue({ id: 'r1', status: 'CANCELLED' });

    await expect(
      controller.cancel('r1', { confirm: true, expectedRefundMinor: 500 }, {
        id: 'user-1',
      } as never),
    ).resolves.toEqual({ id: 'r1', status: 'CANCELLED' });
    expect(checkout.cancelByUser).toHaveBeenCalledWith('user-1', 'r1', 500);
  });
});
