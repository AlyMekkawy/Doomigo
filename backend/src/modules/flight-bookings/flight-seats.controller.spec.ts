import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { EmailVerifiedGuard } from '../auth/guards/email-verified.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { FlightSeatsController } from './flight-seats.controller';
import { FlightSeatsService } from './flight-seats.service';

describe('FlightSeatsController (FLT-28)', () => {
  let controller: FlightSeatsController;
  const seats = { getSeats: jest.fn(), selectSeat: jest.fn() };
  const user = { id: 'u1', role: Role.TRAVELER, sessionId: 's1' };
  const handler = (name: keyof FlightSeatsController) =>
    Object.getOwnPropertyDescriptor(FlightSeatsController.prototype, name)!
      .value as object;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [FlightSeatsController],
      providers: [{ provide: FlightSeatsService, useValue: seats }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(EmailVerifiedGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = module.get(FlightSeatsController);
  });

  it('reads the seat maps as the session user (ACC-11)', async () => {
    seats.getSeats.mockResolvedValue({ bookingId: 'b1' });

    await expect(controller.getSeats('b1', user)).resolves.toEqual({
      bookingId: 'b1',
    });
    expect(seats.getSeats).toHaveBeenCalledWith('u1', 'b1');
  });

  it('chooses a seat as the session user', async () => {
    const dto = { passengerId: 'p1', direction: 'OUTBOUND', seat: '1A' };

    await controller.selectSeat('b1', dto as never, user);

    expect(seats.selectSeat).toHaveBeenCalledWith('u1', 'b1', dto);
  });

  it.each(['getSeats', 'selectSeat'] as const)(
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

  it('choosing a seat also needs a verified email (ACC-02)', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, handler('selectSeat'))).toEqual(
      [JwtAuthGuard, RolesGuard, EmailVerifiedGuard],
    );
  });
});
