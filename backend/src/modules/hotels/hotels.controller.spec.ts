import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CreateHotelDto } from './dto/create-hotel.dto';
import { CreateRoomDto } from './dto/create-room.dto';
import { HotelsController } from './hotels.controller';
import { AvailabilityStatus } from './hotels.enums';
import { HotelsService } from './hotels.service';

describe('HotelsController', () => {
  let controller: HotelsController;
  const hotelsService = {
    create: jest.fn(),
    updateHotel: jest.fn(),
    updateHotelPolicies: jest.fn(),
    createRoom: jest.fn(),
    createRoomAvailability: jest.fn(),
    updateRoom: jest.fn(),
    updateRoomAvailability: jest.fn(),
  };
  const dto = { name: 'Nile Palace' } as CreateHotelDto;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HotelsController],
      providers: [{ provide: HotelsService, useValue: hotelsService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<HotelsController>(HotelsController);
  });

  it('delegates creation to the service and returns its result (HTL-01)', async () => {
    const hotel = { id: 'hotel-id' };
    const photos = [{ buffer: Buffer.from('photo') }];
    hotelsService.create.mockResolvedValue(hotel);

    await expect(controller.create(dto, photos)).resolves.toBe(hotel);
    expect(hotelsService.create).toHaveBeenCalledWith(dto, photos);
  });

  it('passes an empty list when no photos are uploaded', async () => {
    hotelsService.create.mockResolvedValue({});

    await controller.create(dto);

    expect(hotelsService.create).toHaveBeenCalledWith(dto, []);
  });

  it('edits the hotel as the signed-in moderator (HTL-01)', async () => {
    const hotel = { id: 'hotel-id' };
    const body = { name: 'Nile Grand' };
    const photos = [{ buffer: Buffer.from('photo') }];
    const moderator = { id: 'user-id', role: Role.HOTEL_MODERATOR, sessionId: 'session-id' };
    hotelsService.updateHotel.mockResolvedValue(hotel);

    await expect(controller.update('hotel-id', moderator, body, photos)).resolves.toBe(hotel);
    expect(hotelsService.updateHotel).toHaveBeenCalledWith('hotel-id', 'user-id', body, photos);

    await controller.update('hotel-id', moderator, body);
    expect(hotelsService.updateHotel).toHaveBeenLastCalledWith('hotel-id', 'user-id', body, []);
  });

  it('adds a room as the signed-in moderator', async () => {
    const room = { id: 'room-id' };
    const roomDto = { roomNumber: '101' } as CreateRoomDto;
    const moderator = { id: 'user-id', role: Role.HOTEL_MODERATOR, sessionId: 'session-id' };
    hotelsService.createRoom.mockResolvedValue(room);

    await expect(controller.createRoom('hotel-id', moderator, roomDto)).resolves.toBe(room);
    expect(hotelsService.createRoom).toHaveBeenCalledWith('hotel-id', 'user-id', roomDto);
  });

  it('edits a room as the signed-in moderator (HTL-05)', async () => {
    const room = { id: 'room-id' };
    const body = { bedCount: 2 };
    const moderator = { id: 'user-id', role: Role.HOTEL_MODERATOR, sessionId: 'session-id' };
    hotelsService.updateRoom.mockResolvedValue(room);

    await expect(controller.updateRoom('hotel-id', 'room-id', moderator, body)).resolves.toBe(room);
    expect(hotelsService.updateRoom).toHaveBeenCalledWith(
      'hotel-id',
      'room-id',
      'user-id',
      body,
    );
  });

  it('blocks room availability as the signed-in moderator (HTL-06)', async () => {
    const result = { updatedNights: 2 };
    const body = {
      startDate: '2099-01-01',
      endDate: '2099-01-03',
      status: AvailabilityStatus.BLOCKED as const,
    };
    const moderator = { id: 'user-id', role: Role.HOTEL_MODERATOR, sessionId: 'session-id' };
    hotelsService.updateRoomAvailability.mockResolvedValue(result);

    await expect(
      controller.updateRoomAvailability('hotel-id', 'room-id', moderator, body),
    ).resolves.toBe(result);
    expect(hotelsService.updateRoomAvailability).toHaveBeenCalledWith(
      'hotel-id',
      'room-id',
      'user-id',
      body,
    );
  });

  it('defines room availability as the signed-in moderator (HTL-04)', async () => {
    const range = { nightCount: 3 };
    const body = { startDate: '2099-01-01', endDate: '2099-01-03' };
    const moderator = { id: 'user-id', role: Role.HOTEL_MODERATOR, sessionId: 'session-id' };
    hotelsService.createRoomAvailability.mockResolvedValue(range);

    await expect(
      controller.createRoomAvailability('hotel-id', 'room-id', moderator, body),
    ).resolves.toBe(range);
    expect(hotelsService.createRoomAvailability).toHaveBeenCalledWith(
      'hotel-id',
      'room-id',
      'user-id',
      body,
    );
  });

  it('sets the check-in and check-out times as the signed-in moderator (HTL-09)', async () => {
    const policies = { hotelId: 'hotel-id' };
    const body = { checkInTime: '15:00', checkOutTime: '11:00' };
    const moderator = { id: 'user-id', role: Role.HOTEL_MODERATOR, sessionId: 'session-id' };
    hotelsService.updateHotelPolicies.mockResolvedValue(policies);

    await expect(controller.updatePolicies('hotel-id', moderator, body)).resolves.toBe(policies);
    expect(hotelsService.updateHotelPolicies).toHaveBeenCalledWith('hotel-id', 'user-id', body);
  });
});
