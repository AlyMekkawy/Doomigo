import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { EmailVerifiedGuard } from '../auth/guards/email-verified.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { FlightBookingsController } from './flight-bookings.controller';
import { FlightBookingGroup } from './flight-bookings.enums';
import { FlightChangeService } from './flight-change.service';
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
  const changes = { quote: jest.fn(), change: jest.fn() };
  const user = { id: 'u1', role: Role.TRAVELER, sessionId: 's1' };
  const handler = (name: keyof FlightBookingsController) =>
    Object.getOwnPropertyDescriptor(FlightBookingsController.prototype, name)!
      .value as object;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [FlightBookingsController],
      providers: [
        { provide: FlightCheckoutService, useValue: checkout },
        { provide: FlightChangeService, useValue: changes },
      ],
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

  // Project Description §8.4: POST /api/flight-bookings/hold (FLT-22) is the same operation as
  // POST /api/flight-bookings.
  it('hold is the same operation as book: same service call, guards, roles and status', async () => {
    checkout.book.mockResolvedValue({ id: 'b1' });
    const dto = { tripType: 'ONE_WAY', userId: 'someone-else' } as never;

    await expect(controller.hold(dto, user)).resolves.toEqual({ id: 'b1' });
    expect(checkout.book).toHaveBeenCalledWith('u1', dto);
    for (const key of [GUARDS_METADATA, ROLES_KEY, HTTP_CODE_METADATA]) {
      expect(Reflect.getMetadata(key, handler('hold'))).toEqual(
        Reflect.getMetadata(key, handler('book')),
      );
    }
    expect(Reflect.getMetadata(GUARDS_METADATA, handler('hold'))).toContain(
      EmailVerifiedGuard,
    );
    expect(Reflect.getMetadata(PATH_METADATA, handler('hold'))).toBe('hold');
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

  it('quotes a flight change for the session user (FLT-27)', async () => {
    changes.quote.mockResolvedValue({ differenceMinor: 4500 });
    const query = { direction: 'OUTBOUND', flightId: 'f2' } as never;

    await expect(controller.changeQuote('b1', query, user)).resolves.toEqual({
      differenceMinor: 4500,
    });
    expect(changes.quote).toHaveBeenCalledWith('u1', 'b1', 'OUTBOUND', 'f2');
  });

  it("changes a flight of the session user's booking with the confirmed difference (FLT-27)", async () => {
    changes.change.mockResolvedValue({ change: { id: 'c1' } });
    const dto = {
      direction: 'RETURN',
      flightId: 'f3',
      expectedDifferenceMinor: -1000,
    } as never;

    await expect(controller.change('b1', dto, user)).resolves.toEqual({
      change: { id: 'c1' },
    });
    expect(changes.change).toHaveBeenCalledWith('u1', 'b1', dto);
  });

  describe('guards', () => {
    it.each(['changeQuote', 'change'] as const)(
      '%s (FLT-27) needs a session and the traveler role',
      (name) => {
        expect(Reflect.getMetadata(GUARDS_METADATA, handler(name))).toEqual(
          expect.arrayContaining([JwtAuthGuard, RolesGuard]),
        );
        expect(Reflect.getMetadata(ROLES_KEY, handler(name))).toEqual([
          Role.TRAVELER,
        ]);
      },
    );

    it('changing a flight needs a verified email, as booking does (ACC-02); the quote does not', () => {
      expect(Reflect.getMetadata(GUARDS_METADATA, handler('change'))).toContain(
        EmailVerifiedGuard,
      );
      expect(
        Reflect.getMetadata(GUARDS_METADATA, handler('changeQuote')),
      ).not.toContain(EmailVerifiedGuard);
    });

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
