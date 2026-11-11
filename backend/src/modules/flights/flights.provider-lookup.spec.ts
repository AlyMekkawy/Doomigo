import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { StorageService } from '../../common/media/storage.service';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { UsersService } from '../users/users.service';
import { FLIGHT_BOOKING_NOTIFIER, FlightsService } from './flights.service';
import { Airline } from './schemas/airline.schema';
import { Flight } from './schemas/flight.schema';

// ACC-13 / ACC-15: provider methods used by the admin moderator and provider routes.
// Kept apart from flights.service.spec.ts.
describe('FlightsService provider methods (ACC-13, ACC-15)', () => {
  let service: FlightsService;
  const airlineModel = {
    findById: jest.fn(),
    updateOne: jest.fn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightsService,
        { provide: getModelToken(Airline.name), useValue: airlineModel },
        // Not used by these methods; FlightsService needs them to be constructed.
        { provide: getModelToken(Flight.name), useValue: {} },
        { provide: ReferenceDataService, useValue: {} },
        { provide: UsersService, useValue: {} },
        { provide: StorageService, useValue: {} },
        { provide: FLIGHT_BOOKING_NOTIFIER, useValue: {} },
      ],
    }).compile();

    service = module.get(FlightsService);
  });

  describe('setAirlineActive (ACC-15)', () => {
    const id = new Types.ObjectId().toString();
    const session = {} as import('mongoose').ClientSession;
    const current = (value: unknown) => {
      const chain = {
        select: jest.fn(),
        session: jest.fn(),
        lean: jest.fn(),
        exec: jest.fn().mockResolvedValue(value),
      };
      chain.select.mockReturnValue(chain);
      chain.session.mockReturnValue(chain);
      chain.lean.mockReturnValue(chain);
      airlineModel.findById.mockReturnValue(chain);
      return chain;
    };
    const updateMatching = (matchedCount: number) =>
      airlineModel.updateOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ matchedCount }),
      });

    it('deactivates an active airline with one update conditional on its current state', async () => {
      const chain = current({ name: 'Nile', isActive: true });
      updateMatching(1);

      await expect(
        service.setAirlineActive(id, false, session),
      ).resolves.toEqual({
        outcome: 'CHANGED',
        name: 'Nile',
      });
      expect(chain.session).toHaveBeenCalledWith(session);
      expect(airlineModel.updateOne).toHaveBeenCalledWith(
        { _id: id, isActive: true },
        { $set: { isActive: false } },
        { session },
      );
    });

    it('reactivates an inactive airline', async () => {
      current({ name: 'Nile', isActive: false });
      updateMatching(1);

      await expect(service.setAirlineActive(id, true)).resolves.toEqual({
        outcome: 'CHANGED',
        name: 'Nile',
      });
      expect(airlineModel.updateOne).toHaveBeenCalledWith(
        { _id: id, isActive: false },
        { $set: { isActive: true } },
        { session: undefined },
      );
    });

    it('reports INVALID_STATE without writing when it is already in that state', async () => {
      current({ name: 'Nile', isActive: false });

      await expect(service.setAirlineActive(id, false)).resolves.toEqual({
        outcome: 'INVALID_STATE',
      });
      expect(airlineModel.updateOne).not.toHaveBeenCalled();
    });

    it('reports INVALID_STATE when another request changed it first', async () => {
      current({ name: 'Nile', isActive: true });
      updateMatching(0);

      await expect(service.setAirlineActive(id, false)).resolves.toEqual({
        outcome: 'INVALID_STATE',
      });
    });

    it('reports NOT_FOUND for an unknown or malformed id', async () => {
      current(null);
      await expect(service.setAirlineActive(id, false)).resolves.toEqual({
        outcome: 'NOT_FOUND',
      });

      airlineModel.findById.mockClear();
      await expect(
        service.setAirlineActive('not-an-id', false),
      ).resolves.toEqual({
        outcome: 'NOT_FOUND',
      });
      expect(airlineModel.findById).not.toHaveBeenCalled();
    });
  });

  describe('claimActiveAirline (ACC-13)', () => {
    const id = new Types.ObjectId().toString();
    const session = {} as import('mongoose').ClientSession;
    const updateMatching = (matchedCount: number) =>
      airlineModel.updateOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ matchedCount }),
      });

    it('really writes the active airline in the given session, so it conflicts with a deactivation', async () => {
      updateMatching(1);

      await expect(service.claimActiveAirline(id, session)).resolves.toBe(true);
      expect(airlineModel.updateOne).toHaveBeenCalledWith(
        { _id: id, isActive: true },
        { $set: { updatedAt: expect.any(Date) } },
        { session },
      );
    });

    it('is false for an unknown or inactive airline', async () => {
      updateMatching(0);

      await expect(service.claimActiveAirline(id, session)).resolves.toBe(
        false,
      );
    });

    it('is false for a malformed id, without writing', async () => {
      await expect(
        service.claimActiveAirline('not-an-id', session),
      ).resolves.toBe(false);
      expect(airlineModel.updateOne).not.toHaveBeenCalled();
    });
  });
});
