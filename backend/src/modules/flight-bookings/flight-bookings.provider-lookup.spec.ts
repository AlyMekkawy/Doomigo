import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { BookingStatus } from '../../common/enums/shared.enums';
import { FlightsService } from '../flights/flights.service';
import { FlightBookingsService } from './flight-bookings.service';
import { FlightBooking } from './schemas/flight-booking.schema';

// ACC-15: who to notify when an airline is deactivated. Kept apart from
// flight-bookings.service.spec.ts.
describe('FlightBookingsService.findUserIdsWithUpcomingFlights (ACC-15)', () => {
  let service: FlightBookingsService;
  const flightBookingModel = { distinct: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightBookingsService,
        {
          provide: getModelToken(FlightBooking.name),
          useValue: flightBookingModel,
        },
        { provide: FlightsService, useValue: {} },
      ],
    }).compile();

    service = module.get(FlightBookingsService);
  });

  it('returns the distinct travelers with a Confirmed booking on a future flight of the airline', async () => {
    const airlineId = new Types.ObjectId();
    const now = new Date('2026-11-09T10:00:00.000Z');
    const travelers = [new Types.ObjectId()];
    flightBookingModel.distinct.mockReturnValue({
      exec: jest.fn().mockResolvedValue(travelers),
    });

    await expect(
      service.findUserIdsWithUpcomingFlights(airlineId.toString(), now),
    ).resolves.toBe(travelers);
    // One segment must match both conditions (an $elemMatch), so a booking whose only
    // future segment is on another airline is left out.
    expect(flightBookingModel.distinct).toHaveBeenCalledWith('userId', {
      status: BookingStatus.CONFIRMED,
      segments: {
        $elemMatch: {
          'flightSnapshot.airlineId': airlineId,
          'flightSnapshot.departureUtc': { $gt: now },
        },
      },
    });
  });
});
