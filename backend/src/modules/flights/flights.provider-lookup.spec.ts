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
  const airlineModel = { exists: jest.fn() };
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
});
