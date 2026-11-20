import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { HotelBookingsService } from './hotel-bookings.service';
import { HotelRoomDeletionController } from './hotel-room-deletion.controller';

describe('HotelRoomDeletionController', () => {
  let controller: HotelRoomDeletionController;
  const hotelBookingsService = { deleteRoom: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HotelRoomDeletionController],
      providers: [
        { provide: HotelBookingsService, useValue: hotelBookingsService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(HotelRoomDeletionController);
  });

  it('deletes the room as the signed-in moderator (HTL-06)', async () => {
    const moderator = {
      id: 'user-id',
      role: Role.HOTEL_MODERATOR,
      sessionId: 'session-id',
    };
    hotelBookingsService.deleteRoom.mockResolvedValue(undefined);

    await expect(
      controller.deleteRoom('hotel-id', 'room-id', moderator),
    ).resolves.toBeUndefined();
    expect(hotelBookingsService.deleteRoom).toHaveBeenCalledWith(
      'hotel-id',
      'room-id',
      'user-id',
    );
  });
});
