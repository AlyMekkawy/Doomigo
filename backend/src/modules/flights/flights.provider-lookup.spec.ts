import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { StorageService } from '../../common/media/storage.service';
import { UsersService } from '../users/users.service';
import { FlightsService } from './flights.service';
import { Airline } from './schemas/airline.schema';

// ACC-13: the lookup used when an admin assigns a moderator to an airline. Kept apart from
// flights.service.spec.ts.
describe('FlightsService.isActiveAirline (ACC-13)', () => {
  let service: FlightsService;
  const airlineModel = {
    exists: jest.fn(),
    findById: jest.fn(),
    updateOne: jest.fn(),
  };
  const existsReturning = (value: unknown) =>
    airlineModel.exists.mockReturnValue({
      exec: jest.fn().mockResolvedValue(value),
    });

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightsService,
        { provide: getModelToken(Airline.name), useValue: airlineModel },
        { provide: UsersService, useValue: {} },
        { provide: StorageService, useValue: {} },
      ],
    }).compile();

    service = module.get(FlightsService);
  });

  it('is true for an active airline, looked up by id and isActive', async () => {
    const id = new Types.ObjectId().toString();
    existsReturning({ _id: id });

    await expect(service.isActiveAirline(id)).resolves.toBe(true);
    expect(airlineModel.exists).toHaveBeenCalledWith({
      _id: id,
      isActive: true,
    });
  });

  it('is false for an unknown or inactive airline', async () => {
    existsReturning(null);

    await expect(
      service.isActiveAirline(new Types.ObjectId().toString()),
    ).resolves.toBe(false);
  });

  it('is false for a malformed id, without querying', async () => {
    await expect(service.isActiveAirline('not-an-id')).resolves.toBe(false);
    expect(airlineModel.exists).not.toHaveBeenCalled();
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
});
