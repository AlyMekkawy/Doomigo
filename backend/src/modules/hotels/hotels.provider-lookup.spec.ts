import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { StorageService } from '../../common/media/storage.service';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { UsersService } from '../users/users.service';
import { HotelsService } from './hotels.service';
import { Hotel } from './schemas/hotel.schema';
import { RoomAvailability } from './schemas/room-availability.schema';
import { Room } from './schemas/room.schema';

// ACC-13 / ACC-15: provider methods used by the admin moderator and provider routes.
// Kept apart from hotels.service.spec.ts.
describe('HotelsService provider methods (ACC-13, ACC-15)', () => {
  let service: HotelsService;
  const hotelModel = {
    findById: jest.fn(),
    updateOne: jest.fn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HotelsService,
        { provide: getModelToken(Hotel.name), useValue: hotelModel },
        { provide: getModelToken(Room.name), useValue: {} },
        { provide: getModelToken(RoomAvailability.name), useValue: {} },
        { provide: ReferenceDataService, useValue: {} },
        { provide: StorageService, useValue: {} },
        { provide: UsersService, useValue: {} },
        { provide: getConnectionToken(), useValue: {} },
      ],
    }).compile();

    service = module.get(HotelsService);
  });

  describe('setHotelActive (ACC-15)', () => {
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
      hotelModel.findById.mockReturnValue(chain);
      return chain;
    };
    const updateMatching = (matchedCount: number) =>
      hotelModel.updateOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ matchedCount }),
      });

    it('deactivates an active hotel with one update conditional on its current state', async () => {
      const chain = current({ name: 'Nile', isActive: true });
      updateMatching(1);

      await expect(service.setHotelActive(id, false, session)).resolves.toEqual(
        {
          outcome: 'CHANGED',
          name: 'Nile',
        },
      );
      expect(chain.session).toHaveBeenCalledWith(session);
      expect(hotelModel.updateOne).toHaveBeenCalledWith(
        { _id: id, isActive: true },
        { $set: { isActive: false } },
        { session },
      );
    });

    it('reactivates an inactive hotel', async () => {
      current({ name: 'Nile', isActive: false });
      updateMatching(1);

      await expect(service.setHotelActive(id, true)).resolves.toEqual({
        outcome: 'CHANGED',
        name: 'Nile',
      });
      expect(hotelModel.updateOne).toHaveBeenCalledWith(
        { _id: id, isActive: false },
        { $set: { isActive: true } },
        { session: undefined },
      );
    });

    it('reports INVALID_STATE without writing when it is already in that state', async () => {
      current({ name: 'Nile', isActive: false });

      await expect(service.setHotelActive(id, false)).resolves.toEqual({
        outcome: 'INVALID_STATE',
      });
      expect(hotelModel.updateOne).not.toHaveBeenCalled();
    });

    it('reports INVALID_STATE when another request changed it first', async () => {
      current({ name: 'Nile', isActive: true });
      updateMatching(0);

      await expect(service.setHotelActive(id, false)).resolves.toEqual({
        outcome: 'INVALID_STATE',
      });
    });

    it('reports NOT_FOUND for an unknown or malformed id', async () => {
      current(null);
      await expect(service.setHotelActive(id, false)).resolves.toEqual({
        outcome: 'NOT_FOUND',
      });

      hotelModel.findById.mockClear();
      await expect(service.setHotelActive('not-an-id', false)).resolves.toEqual(
        {
          outcome: 'NOT_FOUND',
        },
      );
      expect(hotelModel.findById).not.toHaveBeenCalled();
    });
  });

  describe('claimActiveHotel (ACC-13)', () => {
    const id = new Types.ObjectId().toString();
    const session = {} as import('mongoose').ClientSession;
    const updateMatching = (matchedCount: number) =>
      hotelModel.updateOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ matchedCount }),
      });

    it('really writes the active hotel in the given session, so it conflicts with a deactivation', async () => {
      updateMatching(1);

      await expect(service.claimActiveHotel(id, session)).resolves.toBe(true);
      expect(hotelModel.updateOne).toHaveBeenCalledWith(
        { _id: id, isActive: true },
        { $set: { updatedAt: expect.any(Date) } },
        { session },
      );
    });

    it('is false for an unknown or inactive hotel', async () => {
      updateMatching(0);

      await expect(service.claimActiveHotel(id, session)).resolves.toBe(false);
    });

    it('is false for a malformed id, without writing', async () => {
      await expect(
        service.claimActiveHotel('not-an-id', session),
      ).resolves.toBe(false);
      expect(hotelModel.updateOne).not.toHaveBeenCalled();
    });
  });
});
