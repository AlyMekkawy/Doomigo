import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { EmailVerifiedGuard } from '../auth/guards/email-verified.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { FlightBookingsController } from './flight-bookings.controller';
import { FlightBookingGroup } from './flight-bookings.enums';
import { FlightCheckoutService } from './flight-checkout.service';

describe('FlightBookingsController (FLT-19, FLT-21, FLT-22)', () => {
  let controller: FlightBookingsController;
  const checkout = {
    summary: jest.fn(),
    book: jest.fn(),
    getForUser: jest.fn(),
    getForAdmin: jest.fn(),
    getETicket: jest.fn(),
    listForUser: jest.fn(),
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
    expect(checkout.getForAdmin).not.toHaveBeenCalled();
  });

  it('lets an admin open any booking, read only (ACC-11, ACC-17)', async () => {
    checkout.getForAdmin.mockResolvedValue({ id: 'b1' });

    await expect(
      controller.findOne('b1', { ...user, role: Role.ADMIN }),
    ).resolves.toEqual({ id: 'b1' });
    expect(checkout.getForAdmin).toHaveBeenCalledWith('b1');
    expect(checkout.getForUser).not.toHaveBeenCalled();
  });

  it("lists one group of the session user's bookings (FLT-25)", async () => {
    const page = { items: [], page: 2, limit: 5, total: 0 };
    checkout.listForUser.mockResolvedValue(page);
    const query = { group: FlightBookingGroup.PAST, page: 2, limit: 5 };

    await expect(controller.list(query, user)).resolves.toBe(page);
    expect(checkout.listForUser).toHaveBeenCalledWith('u1', query);
  });

  it("sends the session user's e-ticket as a PDF attachment (FLT-23)", async () => {
    const pdf = Buffer.from('%PDF-1.3 test');
    checkout.getETicket.mockResolvedValue({
      fileName: 'e-ticket-AB12CD.pdf',
      pdf,
    });

    const file = await controller.eTicket('b1', user);

    expect(checkout.getETicket).toHaveBeenCalledWith('u1', 'b1');
    expect(file.getHeaders()).toEqual({
      type: 'application/pdf',
      disposition: 'attachment; filename="e-ticket-AB12CD.pdf"',
      length: pdf.length,
    });
  });

  describe('guards', () => {
    it.each(['summary', 'book', 'list', 'eTicket'] as const)(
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

    it('findOne needs a session and the traveler or admin role (ACC-11)', () => {
      expect(Reflect.getMetadata(GUARDS_METADATA, handler('findOne'))).toEqual(
        expect.arrayContaining([JwtAuthGuard, RolesGuard]),
      );
      expect(Reflect.getMetadata(ROLES_KEY, handler('findOne'))).toEqual([
        Role.TRAVELER,
        Role.ADMIN,
      ]);
    });

    it('only booking (proceeding to payment) needs a verified email (ACC-02)', () => {
      expect(Reflect.getMetadata(GUARDS_METADATA, handler('book'))).toEqual([
        JwtAuthGuard,
        RolesGuard,
        EmailVerifiedGuard,
      ]);
      for (const name of ['summary', 'list', 'findOne'] as const) {
        expect(
          Reflect.getMetadata(GUARDS_METADATA, handler(name)),
        ).not.toContain(EmailVerifiedGuard);
      }
    });

    it('declares the list before GET :id, so it is not read as an id (FLT-25)', () => {
      const names = Object.getOwnPropertyNames(
        FlightBookingsController.prototype,
      );
      expect(names.indexOf('list')).toBeLessThan(names.indexOf('findOne'));
    });
  });
});
