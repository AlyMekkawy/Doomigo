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

// ACC-13: the lookup used when an admin assigns a moderator to a hotel. Kept apart from
// hotels.service.spec.ts.
describe('HotelsService.isActiveHotel (ACC-13)', () => {
  let service: HotelsService;
  const hotelModel = { exists: jest.fn() };
  const existsReturning = (value: unknown) =>
    hotelModel.exists.mockReturnValue({
      exec: jest.fn().mockResolvedValue(value),
    });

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

  it('is true for an active hotel, looked up by id and isActive', async () => {
    const id = new Types.ObjectId().toString();
    existsReturning({ _id: id });

    await expect(service.isActiveHotel(id)).resolves.toBe(true);
    expect(hotelModel.exists).toHaveBeenCalledWith({ _id: id, isActive: true });
  });

  it('is false for an unknown or inactive hotel', async () => {
    existsReturning(null);

    await expect(
      service.isActiveHotel(new Types.ObjectId().toString()),
    ).resolves.toBe(false);
  });

  it('is false for a malformed id, without querying', async () => {
    await expect(service.isActiveHotel('not-an-id')).resolves.toBe(false);
    expect(hotelModel.exists).not.toHaveBeenCalled();
  });
});
