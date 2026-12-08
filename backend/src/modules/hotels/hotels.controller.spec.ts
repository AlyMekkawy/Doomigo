import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CreateHotelDto } from './dto/create-hotel.dto';
import { HotelsController } from './hotels.controller';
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
    listAvailableRooms: jest.fn(),
    getManagedRoom: jest.fn(),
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

  it('lists the free rooms for the stay, publicly (HTL-15, GET /api/hotels/:id/rooms/available)', async () => {
    const page = { items: [], total: 0 };
    hotelsService.listAvailableRooms.mockResolvedValue(page);

    await expect(
      controller.listAvailableRooms('hotel-id', {
        checkInDate: '2099-01-01',
        checkOutDate: '2099-01-03',
        page: 2,
        limit: 5,
      }),
    ).resolves.toBe(page);
    expect(hotelsService.listAvailableRooms).toHaveBeenCalledWith(
      'hotel-id',
      { checkInDate: '2099-01-01', checkOutDate: '2099-01-03' },
      2,
      5,
    );
    const handler = Object.getOwnPropertyDescriptor(
      HotelsController.prototype,
      'listAvailableRooms',
    )!.value as object;
    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toBeUndefined();
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(
      ':id/rooms/available',
    );
  });

  it('delegates creation to the service and returns its result (HTL-01)', async () => {
    const hotel = { id: 'hotel-id' };
    const photos = [{ buffer: Buffer.from('photo') }];
    hotelsService.create.mockResolvedValue(hotel);

    const admin = { id: 'admin-id', role: Role.ADMIN, sessionId: 'session-id' };
    await expect(
      controller.create(dto, admin, { ip: '10.0.0.1' } as never, photos),
    ).resolves.toBe(hotel);
    expect(hotelsService.create).toHaveBeenCalledWith(dto, photos, {
      id: 'admin-id',
      ip: '10.0.0.1',
    });
  });

  it('passes an empty list when no photos are uploaded', async () => {
    hotelsService.create.mockResolvedValue({});

    const admin = { id: 'admin-id', role: Role.ADMIN, sessionId: 'session-id' };
    await controller.create(dto, admin, { ip: '10.0.0.1' } as never);

    expect(hotelsService.create).toHaveBeenCalledWith(dto, [], {
      id: 'admin-id',
      ip: '10.0.0.1',
    });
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

  it('adds a room as the signed-in moderator (HTL-03)', async () => {
    const room = { id: 'room-id' };
    const body = {
      roomNumber: '101',
      roomType: 'DOUBLE',
      bedCount: 2,
      maxOccupancy: 3,
      basePriceMinor: 12000,
    };
    const moderator = { id: 'user-id', role: Role.HOTEL_MODERATOR, sessionId: 'session-id' };
    hotelsService.createRoom.mockResolvedValue(room);

    await expect(controller.createRoom('hotel-id', moderator, body)).resolves.toBe(room);
    expect(hotelsService.createRoom).toHaveBeenCalledWith('hotel-id', 'user-id', body, []);

    const photos = [{ buffer: Buffer.from('photo') }];
    await controller.createRoom('hotel-id', moderator, body, photos);
    expect(hotelsService.createRoom).toHaveBeenLastCalledWith('hotel-id', 'user-id', body, photos);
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

  it('reads one room as the signed-in moderator (HTL-05, GET /api/hotels/:id/rooms/:roomId)', async () => {
    const room = { id: 'room-id', today: '2099-01-01', dateRanges: [] };
    const moderator = { id: 'user-id', role: Role.HOTEL_MODERATOR, sessionId: 'session-id' };
    hotelsService.getManagedRoom.mockResolvedValue(room);

    await expect(controller.getRoom('hotel-id', 'room-id', moderator)).resolves.toBe(room);
    expect(hotelsService.getManagedRoom).toHaveBeenCalledWith('hotel-id', 'room-id', 'user-id');
  });

  it('edits a room as the signed-in moderator (HTL-05)', async () => {
    const room = { id: 'room-id' };
    const body = { bedCount: 2, basePriceMinor: 15000 };
    const moderator = { id: 'user-id', role: Role.HOTEL_MODERATOR, sessionId: 'session-id' };
    hotelsService.updateRoom.mockResolvedValue(room);

    await expect(controller.updateRoom('hotel-id', 'room-id', moderator, body)).resolves.toBe(room);
    expect(hotelsService.updateRoom).toHaveBeenCalledWith('hotel-id', 'room-id', 'user-id', body);
  });

  it('removes or reprices room availability as the signed-in moderator (HTL-05)', async () => {
    const result = { removedNights: 3 };
    const body = { startDate: '2099-01-01', endDate: '2099-01-03', remove: true as const };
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

  it('sets the check-in and check-out times as the signed-in moderator (HTL-09)', async () => {
    const policies = { hotelId: 'hotel-id' };
    const body = { checkInTime: '15:00', checkOutTime: '11:00' };
    const moderator = { id: 'user-id', role: Role.HOTEL_MODERATOR, sessionId: 'session-id' };
    hotelsService.updateHotelPolicies.mockResolvedValue(policies);

    await expect(controller.updatePolicies('hotel-id', moderator, body)).resolves.toBe(policies);
    expect(hotelsService.updateHotelPolicies).toHaveBeenCalledWith('hotel-id', 'user-id', body);
  });
});
