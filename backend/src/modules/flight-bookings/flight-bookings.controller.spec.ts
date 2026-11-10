import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CreateFlightHoldDto } from './dto/create-flight-hold.dto';
import { FlightBookingsController } from './flight-bookings.controller';
import { TripDirection, TripType } from './flight-bookings.enums';
import { FlightBookingsService } from './flight-bookings.service';

describe('FlightBookingsController (FLT-22)', () => {
  let controller: FlightBookingsController;
  const flightBookingsService = { createHold: jest.fn() };
  const user = { id: 'u1', role: Role.TRAVELER } as AuthenticatedUser;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [FlightBookingsController],
      providers: [
        { provide: FlightBookingsService, useValue: flightBookingsService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = module.get(FlightBookingsController);
  });

  it('places the hold for the authenticated user', async () => {
    const dto: CreateFlightHoldDto = {
      tripType: TripType.ONE_WAY,
      items: [
        {
          direction: TripDirection.OUTBOUND,
          flightId: 'f1',
          cabinId: 'c1',
        },
      ],
      passengerCounts: { adults: 1, children: 0, infants: 0 },
    };
    const hold = { id: 'h1' };
    flightBookingsService.createHold.mockResolvedValue(hold);

    await expect(controller.createHold(dto, user)).resolves.toBe(hold);
    expect(flightBookingsService.createHold).toHaveBeenCalledWith('u1', dto);
  });
});
