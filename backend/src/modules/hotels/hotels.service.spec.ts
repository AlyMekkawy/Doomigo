import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { ImageMimeType } from '../../common/schemas/image.schema';
import { StorageService } from '../../common/storage/storage.service';
import { MAX_IMAGES_PER_ENTITY } from '../../config/business.constants';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { ProviderType } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { CreateHotelDto } from './dto/create-hotel.dto';
import { CreateRoomDto } from './dto/create-room.dto';
import { HotelsService } from './hotels.service';
import { AvailabilityStatus, RoomStatus } from './hotels.enums';
import { Hotel } from './schemas/hotel.schema';
import { RoomAvailability } from './schemas/room-availability.schema';
import { Room } from './schemas/room.schema';

const queryChain = (result: unknown) => ({
  sort: jest.fn().mockReturnThis(),
  select: jest.fn().mockReturnThis(),
  lean: jest.fn().mockReturnThis(),
  exec: jest.fn().mockResolvedValue(result),
});

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

describe('HotelsService', () => {
  let service: HotelsService;
  const model = {
    find: jest.fn(),
    create: jest.fn(),
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
  };
  const roomModel = {
    find: jest.fn(),
    create: jest.fn(),
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
  };
  const usersService = { findAssignedProviderId: jest.fn() };
  const availabilityModel = {
    find: jest.fn(),
    exists: jest.fn(),
    insertMany: jest.fn(),
    deleteMany: jest.fn(),
    updateMany: jest.fn(),
  };
  const referenceDataService = { findCityById: jest.fn() };
  const storageService = { save: jest.fn(), delete: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HotelsService,
        { provide: getModelToken(Hotel.name), useValue: model },
        { provide: getModelToken(Room.name), useValue: roomModel },
        { provide: getModelToken(RoomAvailability.name), useValue: availabilityModel },
        { provide: ReferenceDataService, useValue: referenceDataService },
        { provide: StorageService, useValue: storageService },
        { provide: UsersService, useValue: usersService },
      ],
    }).compile();

    service = module.get(HotelsService);
  });

  describe('findNamesByIds (ACC-17)', () => {
    it('looks up each valid id once and maps id to name', async () => {
      const id = new Types.ObjectId();
      const query = {
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([{ _id: id, name: 'Nile Palace' }]),
      };
      model.find.mockReturnValue(query);

      const names = await service.findNamesByIds([id.toString(), id.toString(), 'bad']);

      expect(model.find).toHaveBeenCalledWith({ _id: { $in: [id.toString()] } });
      expect(names).toEqual(new Map([[id.toString(), 'Nile Palace']]));
    });

    it('skips the query when there is no valid id', async () => {
      await expect(service.findNamesByIds(['bad'])).resolves.toEqual(new Map());
      expect(model.find).not.toHaveBeenCalled();
    });
  });

  describe('create (HTL-01)', () => {
    const dto: CreateHotelDto = {
      name: 'Nile Palace',
      address: '1 Corniche El Nil',
      cityId: 'cairo',
      checkInTime: '14:00',
      checkOutTime: '12:00',
    };
    const cairo = { id: 'cairo', countryCode: 'EG', timeZone: 'Africa/Cairo' };

    const persisted = (fields: Record<string, unknown>) => ({
      _id: new Types.ObjectId(),
      ...fields,
      images: ((fields.images ?? []) as Record<string, unknown>[]).map((image) => ({
        _id: new Types.ObjectId(),
        ...image,
      })),
    });

    const failureDetails = async (promise: Promise<unknown>) => {
      const error = (await promise.catch((caught: unknown) => caught)) as {
        getResponse: () => { code: string; details: Record<string, string[]> };
      };
      return error.getResponse();
    };

    beforeEach(() => {
      referenceDataService.findCityById.mockResolvedValue(cairo);
      model.create.mockImplementation((fields: Record<string, unknown>) =>
        Promise.resolve(persisted(fields)),
      );
      storageService.save.mockResolvedValue({ url: '/api/uploads/k.png', storageKey: 'k.png' });
      storageService.delete.mockResolvedValue(undefined);
    });

    it('stores sniffed photos and persists them with the city time zone', async () => {
      const result = await service.create(dto, [{ buffer: PNG }]);

      expect(storageService.save).toHaveBeenCalledWith(PNG, ImageMimeType.PNG);
      expect(model.create).toHaveBeenCalledWith(
        expect.objectContaining({
          cityId: 'cairo',
          timeZone: 'Africa/Cairo',
          amenities: [],
          images: [
            expect.objectContaining({
              url: '/api/uploads/k.png',
              storageKey: 'k.png',
              mimeType: ImageMimeType.PNG,
              sizeBytes: PNG.length,
            }),
          ],
        }),
      );
      expect(result.countryCode).toBe('EG');
      expect(result.images[0]).not.toHaveProperty('storageKey');
    });

    it('prefers a supplied time zone over the city time zone', async () => {
      await service.create(Object.assign({}, dto, { timeZone: 'Europe/Paris' }), []);

      expect(model.create).toHaveBeenCalledWith(
        expect.objectContaining({ timeZone: 'Europe/Paris' }),
      );
    });

    it('rejects an unknown city before storing anything', async () => {
      referenceDataService.findCityById.mockResolvedValue(null);

      const response = await failureDetails(service.create(dto, [{ buffer: PNG }]));

      expect(response.code).toBe('VALIDATION_FAILED');
      expect(response.details.cityId).toHaveLength(1);
      expect(storageService.save).not.toHaveBeenCalled();
    });

    it('rejects when neither the request nor the city has a time zone', async () => {
      referenceDataService.findCityById.mockResolvedValue({ ...cairo, timeZone: null });

      const response = await failureDetails(service.create(dto, []));

      expect(response.details.timeZone).toHaveLength(1);
      expect(model.create).not.toHaveBeenCalled();
    });

    it('stores nothing when any photo fails sniffing', async () => {
      const photos = [{ buffer: PNG }, { buffer: Buffer.from('not an image') }];

      const response = await failureDetails(service.create(dto, photos));

      expect(response.details.photos).toHaveLength(1);
      expect(storageService.save).not.toHaveBeenCalled();
      expect(model.create).not.toHaveBeenCalled();
    });

    it('rejects more photos than the limit', async () => {
      const photos = Array.from({ length: MAX_IMAGES_PER_ENTITY + 1 }, () => ({ buffer: PNG }));

      const response = await failureDetails(service.create(dto, photos));

      expect(response.details.photos).toHaveLength(1);
      expect(storageService.save).not.toHaveBeenCalled();
    });

    it('deletes stored photos when the hotel cannot be saved', async () => {
      const failure = new Error('insert failed');
      model.create.mockRejectedValue(failure);

      await expect(service.create(dto, [{ buffer: PNG }])).rejects.toBe(failure);

      expect(storageService.delete).toHaveBeenCalledWith('k.png');
    });

    it('deletes earlier photos when a later one cannot be stored', async () => {
      const failure = new Error('disk full');
      storageService.save
        .mockResolvedValueOnce({ url: '/api/uploads/k.png', storageKey: 'k.png' })
        .mockRejectedValueOnce(failure);

      await expect(
        service.create(dto, [{ buffer: PNG }, { buffer: PNG }]),
      ).rejects.toBe(failure);

      expect(storageService.delete).toHaveBeenCalledTimes(1);
      expect(storageService.delete).toHaveBeenCalledWith('k.png');
      expect(model.create).not.toHaveBeenCalled();
    });

    it('still reports the original failure when cleanup fails', async () => {
      const failure = new Error('insert failed');
      model.create.mockRejectedValue(failure);
      storageService.delete.mockRejectedValue(new Error('cleanup failed'));

      await expect(service.create(dto, [{ buffer: PNG }])).rejects.toBe(failure);
    });
  });

  describe('createRoom', () => {
    const hotelId = new Types.ObjectId().toString();
    const moderatorId = new Types.ObjectId().toString();
    const dto: CreateRoomDto = {
      roomNumber: '101',
      roomType: 'DOUBLE',
      bedCount: 2,
      maxOccupancy: 2,
      basePriceMinor: 9000,
    };

    beforeEach(() => {
      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      model.findOne.mockReturnValue(
        queryChain({ _id: new Types.ObjectId(hotelId), timeZone: 'Africa/Cairo' }),
      );
      roomModel.create.mockImplementation((fields: Record<string, unknown>) =>
        Promise.resolve({
          ...fields,
          _id: new Types.ObjectId(),
          hotelId: new Types.ObjectId(hotelId),
          status: RoomStatus.ACTIVE,
        }),
      );
    });

    it('checks ownership by hotel provider type and sets the booking currency', async () => {
      const result = await service.createRoom(hotelId, moderatorId, dto);

      expect(usersService.findAssignedProviderId).toHaveBeenCalledWith(
        moderatorId,
        ProviderType.HOTEL,
      );
      expect(roomModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ hotelId, roomNumber: '101', currency: 'USD' }),
      );
      expect(result.hotelId).toBe(hotelId);
      expect(result.bedCount).toBe(2);
    });

    it('forbids a moderator assigned to another hotel without touching hotels', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(new Types.ObjectId().toString());

      await expect(service.createRoom(hotelId, moderatorId, dto)).rejects.toMatchObject({
        status: 403,
      });

      expect(model.findOne).not.toHaveBeenCalled();
      expect(roomModel.create).not.toHaveBeenCalled();
    });

    it('forbids a user with no hotel assignment', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(null);

      await expect(service.createRoom(hotelId, moderatorId, dto)).rejects.toMatchObject({
        status: 403,
      });
    });

    it('returns 404 when the assigned hotel is inactive', async () => {
      model.findOne.mockReturnValue(queryChain(null));

      await expect(service.createRoom(hotelId, moderatorId, dto)).rejects.toMatchObject({
        status: 404,
      });

      expect(model.findOne).toHaveBeenCalledWith({ _id: hotelId, isActive: true });
      expect(roomModel.create).not.toHaveBeenCalled();
    });

    it('turns a duplicate key error into ROOM_NUMBER_TAKEN', async () => {
      roomModel.create.mockRejectedValue(Object.assign(new Error('dup'), { code: 11000 }));

      await expect(service.createRoom(hotelId, moderatorId, dto)).rejects.toMatchObject({
        status: 409,
        response: expect.objectContaining({ code: 'ROOM_NUMBER_TAKEN' }),
      });
    });

    it('rethrows any other persistence error', async () => {
      const failure = new Error('db down');
      roomModel.create.mockRejectedValue(failure);

      await expect(service.createRoom(hotelId, moderatorId, dto)).rejects.toBe(failure);
    });
  });

  describe('createRoomAvailability (HTL-04)', () => {
    const hotelObjectId = new Types.ObjectId();
    const hotelId = hotelObjectId.toString();
    const roomObjectId = new Types.ObjectId();
    const roomId = roomObjectId.toString();
    const moderatorId = new Types.ObjectId().toString();
    const dto = { startDate: '2099-01-01', endDate: '2099-01-03' };
    const execResolving = (value: unknown) => ({
      exec: jest.fn().mockResolvedValue(value),
    });

    beforeEach(() => {
      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      model.findOne.mockReturnValue(
        queryChain({ _id: hotelObjectId, timeZone: 'Africa/Cairo' }),
      );
      roomModel.findOne.mockReturnValue(
        queryChain({ _id: roomObjectId, basePriceMinor: 9000, currency: 'USD' }),
      );
      availabilityModel.exists.mockReturnValue(execResolving(null));
      availabilityModel.insertMany.mockResolvedValue([]);
      availabilityModel.deleteMany.mockReturnValue(execResolving({ deletedCount: 0 }));
    });

    const insertedNights = () =>
      availabilityModel.insertMany.mock.calls[0][0] as { _id: Types.ObjectId }[];

    it('inserts one night per date at the base price, end date included', async () => {
      const result = await service.createRoomAvailability(hotelId, roomId, moderatorId, dto);

      expect(availabilityModel.exists).toHaveBeenCalledWith({
        roomId: roomObjectId,
        localDate: { $gte: '2099-01-01', $lte: '2099-01-03' },
      });
      expect(insertedNights()).toEqual(
        ['2099-01-01', '2099-01-02', '2099-01-03'].map((localDate) => ({
          _id: expect.any(Types.ObjectId),
          roomId: roomObjectId,
          hotelId: hotelObjectId,
          localDate,
          priceMinor: 9000,
          currency: 'USD',
        })),
      );
      expect(result).toEqual({
        hotelId,
        roomId,
        startDate: '2099-01-01',
        endDate: '2099-01-03',
        nightCount: 3,
        priceMinor: 9000,
        currency: 'USD',
      });
    });

    it('checks ownership before loading the room', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(new Types.ObjectId().toString());

      await expect(
        service.createRoomAvailability(hotelId, roomId, moderatorId, dto),
      ).rejects.toMatchObject({ status: 403 });

      expect(roomModel.findOne).not.toHaveBeenCalled();
    });

    it('rejects a malformed room id without querying rooms', async () => {
      await expect(
        service.createRoomAvailability(hotelId, 'bad', moderatorId, dto),
      ).rejects.toMatchObject({ status: 404 });

      expect(roomModel.findOne).not.toHaveBeenCalled();
    });

    it('only accepts an active, undeleted room of this hotel', async () => {
      roomModel.findOne.mockReturnValue(queryChain(null));

      await expect(
        service.createRoomAvailability(hotelId, roomId, moderatorId, dto),
      ).rejects.toMatchObject({ status: 404 });

      expect(roomModel.findOne).toHaveBeenCalledWith({
        _id: roomId,
        hotelId,
        status: RoomStatus.ACTIVE,
        deletedAt: null,
      });
    });

    it('rejects an overlap found up front without inserting', async () => {
      availabilityModel.exists.mockReturnValue(execResolving({ _id: 'row' }));

      await expect(
        service.createRoomAvailability(hotelId, roomId, moderatorId, dto),
      ).rejects.toMatchObject({
        status: 409,
        response: expect.objectContaining({ code: 'AVAILABILITY_OVERLAP' }),
      });

      expect(availabilityModel.insertMany).not.toHaveBeenCalled();
    });

    it('removes only its own rows and reports an overlap on a parallel duplicate', async () => {
      availabilityModel.insertMany.mockRejectedValue(
        Object.assign(new Error('dup'), { code: 11000 }),
      );

      await expect(
        service.createRoomAvailability(hotelId, roomId, moderatorId, dto),
      ).rejects.toMatchObject({
        status: 409,
        response: expect.objectContaining({ code: 'AVAILABILITY_OVERLAP' }),
      });

      expect(availabilityModel.deleteMany).toHaveBeenCalledWith({
        _id: { $in: insertedNights().map((night) => night._id) },
        status: AvailabilityStatus.AVAILABLE,
      });
    });

    it('cleans up and rethrows any other insert failure', async () => {
      const failure = new Error('db down');
      availabilityModel.insertMany.mockRejectedValue(failure);

      await expect(
        service.createRoomAvailability(hotelId, roomId, moderatorId, dto),
      ).rejects.toBe(failure);

      expect(availabilityModel.deleteMany).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateRoom (HTL-05)', () => {
    const hotelObjectId = new Types.ObjectId();
    const hotelId = hotelObjectId.toString();
    const roomObjectId = new Types.ObjectId();
    const roomId = roomObjectId.toString();
    const moderatorId = new Types.ObjectId().toString();
    const removeAvailability = { startDate: '2099-01-01', endDate: '2099-01-03' };
    const removalDates = { $gte: '2099-01-01', $lte: '2099-01-03' };
    const editableStatuses = {
      $in: [AvailabilityStatus.AVAILABLE, AvailabilityStatus.BLOCKED],
    };
    const execResolving = (value: unknown) => ({
      exec: jest.fn().mockResolvedValue(value),
    });

    beforeEach(() => {
      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      model.findOne.mockReturnValue(
        queryChain({ _id: hotelObjectId, timeZone: 'Africa/Cairo' }),
      );
      roomModel.findOne.mockReturnValue(
        queryChain({ _id: roomObjectId, basePriceMinor: 9000, currency: 'USD' }),
      );
      roomModel.findOneAndUpdate.mockReturnValue(
        execResolving({
          _id: roomObjectId,
          hotelId: hotelObjectId,
          bedCount: 2,
          basePriceMinor: 15000,
          currency: 'USD',
          status: RoomStatus.ACTIVE,
        }),
      );
      availabilityModel.find.mockReturnValue(queryChain([]));
      availabilityModel.deleteMany.mockReturnValue(execResolving({ deletedCount: 3 }));
      availabilityModel.updateMany.mockReturnValue(execResolving({ modifiedCount: 5 }));
    });

    const expectNoWrites = () => {
      expect(roomModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(availabilityModel.deleteMany).not.toHaveBeenCalled();
      expect(availabilityModel.updateMany).not.toHaveBeenCalled();
    };

    it('rejects an empty update before any lookup', async () => {
      await expect(
        service.updateRoom(hotelId, roomId, moderatorId, {}),
      ).rejects.toMatchObject({ status: 400 });

      expect(usersService.findAssignedProviderId).not.toHaveBeenCalled();
      expectNoWrites();
    });

    it('sets only the fields that were sent', async () => {
      await service.updateRoom(hotelId, roomId, moderatorId, { bedCount: 2 });

      expect(roomModel.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: roomObjectId, hotelId, status: RoomStatus.ACTIVE, deletedAt: null },
        { $set: { bedCount: 2 } },
        { returnDocument: 'after', runValidators: true },
      );
      expect(availabilityModel.updateMany).not.toHaveBeenCalled();
      expect(availabilityModel.deleteMany).not.toHaveBeenCalled();
    });

    it('reprices only unreserved nights from today onward', async () => {
      const result = await service.updateRoom(hotelId, roomId, moderatorId, {
        basePriceMinor: 15000,
      });

      expect(availabilityModel.updateMany).toHaveBeenCalledWith(
        {
          roomId: roomObjectId,
          localDate: { $gte: expect.any(String) },
          status: editableStatuses,
        },
        { $set: { priceMinor: 15000 } },
      );
      expect(result.repricedNights).toBe(5);
      expect(result.removedNights).toBe(0);
    });

    it('deletes only unreserved nights in the range', async () => {
      const result = await service.updateRoom(hotelId, roomId, moderatorId, {
        removeAvailability,
      });

      expect(availabilityModel.find).toHaveBeenCalledWith({
        roomId: roomObjectId,
        localDate: removalDates,
        status: { $in: [AvailabilityStatus.HELD, AvailabilityStatus.BOOKED] },
      });
      expect(availabilityModel.deleteMany).toHaveBeenCalledWith({
        roomId: roomObjectId,
        localDate: removalDates,
        status: editableStatuses,
      });
      expect(result.removedNights).toBe(3);
    });

    it('removes nights before repricing, so removed nights are not counted', async () => {
      await service.updateRoom(hotelId, roomId, moderatorId, {
        basePriceMinor: 15000,
        removeAvailability,
      });

      const [removalOrder] = availabilityModel.deleteMany.mock.invocationCallOrder;
      const [repriceOrder] = availabilityModel.updateMany.mock.invocationCallOrder;
      expect(removalOrder).toBeLessThan(repriceOrder);
    });

    it('refuses a range with reservations before any write', async () => {
      availabilityModel.find.mockReturnValue(
        queryChain([{ localDate: '2099-01-02' }]),
      );

      await expect(
        service.updateRoom(hotelId, roomId, moderatorId, {
          bedCount: 2,
          basePriceMinor: 15000,
          removeAvailability,
        }),
      ).rejects.toMatchObject({
        status: 409,
        response: expect.objectContaining({
          code: 'ROOM_HAS_FUTURE_BOOKINGS',
          message: expect.stringContaining('2099-01-02'),
        }),
      });

      expectNoWrites();
    });

    it('rejects a range starting in the past before any write', async () => {
      await expect(
        service.updateRoom(hotelId, roomId, moderatorId, {
          bedCount: 2,
          removeAvailability: { startDate: '2000-01-01', endDate: '2099-01-01' },
        }),
      ).rejects.toMatchObject({ status: 400 });

      expect(availabilityModel.find).not.toHaveBeenCalled();
      expectNoWrites();
    });

    it('checks ownership before loading the room', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(null);

      await expect(
        service.updateRoom(hotelId, roomId, moderatorId, { bedCount: 2 }),
      ).rejects.toMatchObject({ status: 403 });

      expect(roomModel.findOne).not.toHaveBeenCalled();
      expectNoWrites();
    });

    it('returns 404 and touches no nights if the room disappears mid-update', async () => {
      roomModel.findOneAndUpdate.mockReturnValue(execResolving(null));

      await expect(
        service.updateRoom(hotelId, roomId, moderatorId, {
          basePriceMinor: 15000,
          removeAvailability,
        }),
      ).rejects.toMatchObject({ status: 404 });

      expect(availabilityModel.deleteMany).not.toHaveBeenCalled();
      expect(availabilityModel.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('updateHotel (HTL-01)', () => {
    const hotelObjectId = new Types.ObjectId();
    const hotelId = hotelObjectId.toString();
    const moderatorId = new Types.ObjectId().toString();
    const firstImage = {
      _id: new Types.ObjectId(),
      url: '/api/uploads/first.png',
      storageKey: 'first.png',
      mimeType: ImageMimeType.PNG,
      sizeBytes: 10,
      uploadedAt: new Date(),
    };
    const secondImage = { ...firstImage, _id: new Types.ObjectId(), storageKey: 'second.png' };
    const updatedHotel = {
      _id: hotelObjectId,
      cityId: 'cairo',
      amenities: [],
      images: [],
    };
    const execResolving = (value: unknown) => ({
      exec: jest.fn().mockResolvedValue(value),
    });

    beforeEach(() => {
      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      model.findOne.mockReturnValue(
        queryChain({
          _id: hotelObjectId,
          timeZone: 'Africa/Cairo',
          images: [firstImage, secondImage],
        }),
      );
      model.findOneAndUpdate.mockReturnValue(execResolving(updatedHotel));
      referenceDataService.findCityById.mockResolvedValue({
        id: 'cairo',
        countryCode: 'EG',
        timeZone: 'Africa/Cairo',
      });
      storageService.save.mockResolvedValue({ url: '/api/uploads/new.png', storageKey: 'new.png' });
      storageService.delete.mockResolvedValue(undefined);
    });

    const updateArguments = () =>
      model.findOneAndUpdate.mock.calls[0] as [
        Record<string, unknown>,
        { $set: Record<string, unknown> },
      ];

    it('rejects an empty update before any lookup', async () => {
      await expect(
        service.updateHotel(hotelId, moderatorId, { name: undefined }, []),
      ).rejects.toMatchObject({ status: 400 });

      expect(usersService.findAssignedProviderId).not.toHaveBeenCalled();
    });

    it('sets only the fields sent, with no photo guard when photos stay the same', async () => {
      await service.updateHotel(hotelId, moderatorId, { name: 'Nile Grand' }, []);

      const [filter, update] = updateArguments();
      expect(filter).toEqual({ _id: hotelObjectId, isActive: true });
      expect(update).toEqual({ $set: { name: 'Nile Grand' } });
    });

    it('uses the time zone of a new city, and a supplied one over it', async () => {
      referenceDataService.findCityById.mockResolvedValue({
        id: 'paris',
        countryCode: 'FR',
        timeZone: 'Europe/Paris',
      });

      const result = await service.updateHotel(hotelId, moderatorId, { cityId: 'paris' }, []);
      expect(updateArguments()[1].$set).toEqual({ cityId: 'paris', timeZone: 'Europe/Paris' });
      expect(result.countryCode).toBe('FR');

      model.findOneAndUpdate.mockClear();
      await service.updateHotel(
        hotelId,
        moderatorId,
        { cityId: 'paris', timeZone: 'Asia/Tokyo' },
        [],
      );
      expect(updateArguments()[1].$set).toEqual({ cityId: 'paris', timeZone: 'Asia/Tokyo' });
    });

    it('rejects a time zone without a city before any write', async () => {
      await expect(
        service.updateHotel(hotelId, moderatorId, { timeZone: 'Asia/Tokyo' }, []),
      ).rejects.toMatchObject({ status: 400 });

      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('guards a photo change against concurrent changes', async () => {
      await service.updateHotel(
        hotelId,
        moderatorId,
        { removePhotoIds: [firstImage._id.toString()] },
        [],
      );

      const [filter, update] = updateArguments();
      expect(filter).toEqual({
        _id: hotelObjectId,
        isActive: true,
        images: { $size: 2 },
        'images._id': { $all: [firstImage._id, secondImage._id] },
      });
      expect(update.$set.images).toEqual([secondImage]);
    });

    it('deletes the file of a removed photo only after the update', async () => {
      await service.updateHotel(
        hotelId,
        moderatorId,
        { removePhotoIds: [firstImage._id.toString()] },
        [],
      );

      expect(storageService.delete).toHaveBeenCalledTimes(1);
      expect(storageService.delete).toHaveBeenCalledWith('first.png');
      const [updateOrder] = model.findOneAndUpdate.mock.invocationCallOrder;
      const [deleteOrder] = storageService.delete.mock.invocationCallOrder;
      expect(updateOrder).toBeLessThan(deleteOrder);
    });

    it('still succeeds when deleting a removed file fails', async () => {
      storageService.delete.mockRejectedValue(new Error('disk error'));

      await expect(
        service.updateHotel(
          hotelId,
          moderatorId,
          { removePhotoIds: [firstImage._id.toString()] },
          [],
        ),
      ).resolves.toEqual(expect.objectContaining({ id: hotelId }));
    });

    it('reports a concurrent photo change, removing only the new files', async () => {
      model.findOneAndUpdate.mockReturnValue(execResolving(null));

      await expect(
        service.updateHotel(
          hotelId,
          moderatorId,
          { removePhotoIds: [firstImage._id.toString()] },
          [{ buffer: PNG }],
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: expect.objectContaining({ code: 'HOTEL_PHOTOS_CHANGED' }),
      });

      expect(storageService.delete).toHaveBeenCalledTimes(1);
      expect(storageService.delete).toHaveBeenCalledWith('new.png');
    });

    it('reports a hotel that went inactive when photos are not changing', async () => {
      model.findOneAndUpdate.mockReturnValue(execResolving(null));

      await expect(
        service.updateHotel(hotelId, moderatorId, { name: 'Nile Grand' }, []),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('deletes new files and rethrows when the update fails', async () => {
      const failure = new Error('db down');
      model.findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockRejectedValue(failure),
      });

      await expect(
        service.updateHotel(hotelId, moderatorId, {}, [{ buffer: PNG }]),
      ).rejects.toBe(failure);

      expect(storageService.delete).toHaveBeenCalledWith('new.png');
    });

    it('checks the photo limit against what remains, before storing', async () => {
      const photos = Array.from({ length: MAX_IMAGES_PER_ENTITY - 1 }, () => ({ buffer: PNG }));

      await expect(
        service.updateHotel(hotelId, moderatorId, {}, photos),
      ).rejects.toMatchObject({ status: 400 });
      expect(storageService.save).not.toHaveBeenCalled();

      await expect(
        service.updateHotel(
          hotelId,
          moderatorId,
          { removePhotoIds: [firstImage._id.toString()] },
          photos,
        ),
      ).resolves.toBeDefined();
    });

    it('rejects a photo id not on this hotel before storing', async () => {
      await expect(
        service.updateHotel(
          hotelId,
          moderatorId,
          { removePhotoIds: [new Types.ObjectId().toString()] },
          [{ buffer: PNG }],
        ),
      ).rejects.toMatchObject({ status: 400 });

      expect(storageService.save).not.toHaveBeenCalled();
    });

    it('checks ownership before anything else', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(null);

      await expect(
        service.updateHotel(hotelId, moderatorId, { cityId: 'paris' }, []),
      ).rejects.toMatchObject({ status: 403 });

      expect(referenceDataService.findCityById).not.toHaveBeenCalled();
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });
  });

  describe('HTL-06', () => {
    const hotelObjectId = new Types.ObjectId();
    const hotelId = hotelObjectId.toString();
    const roomObjectId = new Types.ObjectId();
    const roomId = roomObjectId.toString();
    const moderatorId = new Types.ObjectId().toString();
    const dates = { startDate: '2099-01-01', endDate: '2099-01-03' };
    const localDate = { $gte: '2099-01-01', $lte: '2099-01-03' };
    const reservedStatuses = {
      $in: [AvailabilityStatus.HELD, AvailabilityStatus.BOOKED],
    };
    const execResolving = (value: unknown) => ({
      exec: jest.fn().mockResolvedValue(value),
    });

    beforeEach(() => {
      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      model.findOne.mockReturnValue(
        queryChain({ _id: hotelObjectId, timeZone: 'Africa/Cairo' }),
      );
      roomModel.findOne.mockReturnValue(
        queryChain({ _id: roomObjectId, basePriceMinor: 9000, currency: 'USD' }),
      );
      availabilityModel.find.mockReturnValue(queryChain([]));
      availabilityModel.updateMany.mockReturnValue(execResolving({ modifiedCount: 2 }));
      availabilityModel.deleteMany.mockReturnValue(execResolving({ deletedCount: 1 }));
      availabilityModel.exists.mockReturnValue(execResolving(null));
      roomModel.findOneAndUpdate.mockReturnValue(
        execResolving({
          _id: roomObjectId,
          hotelId: hotelObjectId,
          status: RoomStatus.INACTIVE,
        }),
      );
    });

    describe('updateRoomAvailability', () => {
      it('blocks only available nights and stores the reason', async () => {
        const result = await service.updateRoomAvailability(hotelId, roomId, moderatorId, {
          ...dates,
          status: AvailabilityStatus.BLOCKED,
          blockedReason: 'Maintenance',
        });

        expect(availabilityModel.find).toHaveBeenCalledWith({
          roomId: roomObjectId,
          localDate,
          status: reservedStatuses,
        });
        expect(availabilityModel.updateMany).toHaveBeenCalledWith(
          { roomId: roomObjectId, localDate, status: AvailabilityStatus.AVAILABLE },
          { $set: { status: AvailabilityStatus.BLOCKED, blockedReason: 'Maintenance' } },
        );
        expect(result.updatedNights).toBe(2);
      });

      it('refuses to block a range with reservations before any write', async () => {
        availabilityModel.find.mockReturnValue(queryChain([{ localDate: '2099-01-02' }]));

        await expect(
          service.updateRoomAvailability(hotelId, roomId, moderatorId, {
            ...dates,
            status: AvailabilityStatus.BLOCKED,
          }),
        ).rejects.toMatchObject({
          status: 409,
          response: expect.objectContaining({
            code: 'ROOM_HAS_FUTURE_BOOKINGS',
            message: expect.stringContaining('2099-01-02'),
          }),
        });

        expect(availabilityModel.updateMany).not.toHaveBeenCalled();
      });

      it('unblocks only blocked nights, clears the reason and skips the reservation check', async () => {
        await service.updateRoomAvailability(hotelId, roomId, moderatorId, {
          ...dates,
          status: AvailabilityStatus.AVAILABLE,
        });

        expect(availabilityModel.find).not.toHaveBeenCalled();
        expect(availabilityModel.updateMany).toHaveBeenCalledWith(
          { roomId: roomObjectId, localDate, status: AvailabilityStatus.BLOCKED },
          { $set: { status: AvailabilityStatus.AVAILABLE, blockedReason: null } },
        );
      });

      it('rejects a past start and a reason on unblock before any write', async () => {
        await expect(
          service.updateRoomAvailability(hotelId, roomId, moderatorId, {
            startDate: '2000-01-01',
            endDate: '2099-01-01',
            status: AvailabilityStatus.BLOCKED,
          }),
        ).rejects.toMatchObject({ status: 400 });
        await expect(
          service.updateRoomAvailability(hotelId, roomId, moderatorId, {
            ...dates,
            status: AvailabilityStatus.AVAILABLE,
            blockedReason: 'Maintenance',
          }),
        ).rejects.toMatchObject({ status: 400 });

        expect(availabilityModel.updateMany).not.toHaveBeenCalled();
      });
    });

    describe('updateRoom with status', () => {
      it('checks reservations from today onward, then deactivates', async () => {
        const result = await service.updateRoom(hotelId, roomId, moderatorId, {
          status: RoomStatus.INACTIVE,
        });

        expect(availabilityModel.find).toHaveBeenCalledWith({
          roomId: roomObjectId,
          localDate: { $gte: expect.any(String) },
          status: reservedStatuses,
        });
        expect(roomModel.findOneAndUpdate).toHaveBeenCalledWith(
          expect.anything(),
          { $set: { status: RoomStatus.INACTIVE } },
          expect.anything(),
        );
        expect(result.status).toBe(RoomStatus.INACTIVE);
      });

      it('refuses to deactivate with reservations before any write', async () => {
        availabilityModel.find.mockReturnValue(queryChain([{ localDate: '2099-01-02' }]));

        await expect(
          service.updateRoom(hotelId, roomId, moderatorId, { status: RoomStatus.INACTIVE }),
        ).rejects.toMatchObject({ status: 409 });

        expect(roomModel.findOneAndUpdate).not.toHaveBeenCalled();
      });
    });

    describe('findRoomForDeletion', () => {
      it('accepts an inactive room but not a deleted one', async () => {
        await expect(
          service.findRoomForDeletion(hotelId, roomId, moderatorId),
        ).resolves.toEqual({ roomId: roomObjectId, timeZone: 'Africa/Cairo' });

        expect(roomModel.findOne).toHaveBeenCalledWith({
          _id: roomId,
          hotelId,
          deletedAt: null,
        });
      });

      it('rejects a malformed room id without querying rooms', async () => {
        await expect(
          service.findRoomForDeletion(hotelId, 'bad', moderatorId),
        ).rejects.toMatchObject({ status: 404 });

        expect(roomModel.findOne).not.toHaveBeenCalled();
      });

      it('checks ownership before loading the room', async () => {
        usersService.findAssignedProviderId.mockResolvedValue(null);

        await expect(
          service.findRoomForDeletion(hotelId, roomId, moderatorId),
        ).rejects.toMatchObject({ status: 403 });

        expect(roomModel.findOne).not.toHaveBeenCalled();
      });
    });

    describe('softDeleteRoom', () => {
      const room = { roomId: roomObjectId, timeZone: 'Africa/Cairo' };

      it('marks the room deleted and removes future unreserved nights', async () => {
        await service.softDeleteRoom(hotelId, room);

        expect(availabilityModel.exists).toHaveBeenCalledWith({
          roomId: roomObjectId,
          $or: [{ status: reservedStatuses }, { bookingId: { $ne: null } }],
        });
        expect(roomModel.findOneAndUpdate).toHaveBeenCalledWith(
          { _id: roomObjectId, hotelId, deletedAt: null },
          { $set: { status: RoomStatus.INACTIVE, deletedAt: expect.any(Date) } },
        );
        expect(availabilityModel.deleteMany).toHaveBeenCalledWith({
          roomId: roomObjectId,
          localDate: { $gte: expect.any(String) },
          status: { $in: [AvailabilityStatus.AVAILABLE, AvailabilityStatus.BLOCKED] },
        });
      });

      it('refuses when a night shows a reservation, before any write', async () => {
        availabilityModel.exists.mockReturnValue(execResolving({ _id: 'night' }));

        await expect(service.softDeleteRoom(hotelId, room)).rejects.toMatchObject({
          status: 409,
          response: expect.objectContaining({ code: 'ROOM_HAS_BEEN_RESERVED' }),
        });

        expect(roomModel.findOneAndUpdate).not.toHaveBeenCalled();
        expect(availabilityModel.deleteMany).not.toHaveBeenCalled();
      });

      it('returns 404 and keeps the nights if another request deleted it first', async () => {
        roomModel.findOneAndUpdate.mockReturnValue(execResolving(null));

        await expect(service.softDeleteRoom(hotelId, room)).rejects.toMatchObject({
          status: 404,
        });

        expect(availabilityModel.deleteMany).not.toHaveBeenCalled();
      });
    });
  });

  describe('getDetails', () => {
    const hotelId = new Types.ObjectId();
    const stay = { checkInDate: '2099-01-01', checkOutDate: '2099-01-03' };
    const hotel = {
      _id: hotelId,
      name: 'Nile Palace',
      cityId: 'cairo',
      address: '1 Corniche El Nil',
      amenities: [],
      images: [],
      timeZone: 'Africa/Cairo',
      checkInTime: '14:00',
      checkOutTime: '12:00',
      cancellationPolicy: null,
      avgRating: 0,
      reviewCount: 0,
      isActive: true,
    };

    beforeEach(() => {
      model.findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(hotel) });
      referenceDataService.findCityById.mockResolvedValue({
        id: 'cairo',
        countryCode: 'EG',
        timeZone: 'Africa/Cairo',
      });
    });

    it('rejects a malformed id without querying', async () => {
      await expect(service.getDetails('bad')).rejects.toMatchObject({ status: 404 });

      expect(model.findOne).not.toHaveBeenCalled();
    });

    it('looks up active hotels only and reports a miss as 404', async () => {
      model.findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });

      await expect(service.getDetails(hotelId.toString())).rejects.toMatchObject({ status: 404 });

      expect(model.findOne).toHaveBeenCalledWith({
        _id: hotelId.toString(),
        isActive: true,
      });
    });

    it('skips availability queries when there is no stay', async () => {
      const result = await service.getDetails(hotelId.toString());

      expect(result.availableRooms).toBeNull();
      expect(result.countryCode).toBe('EG');
      expect(availabilityModel.find).not.toHaveBeenCalled();
    });

    it('reports a null country when the city is missing', async () => {
      referenceDataService.findCityById.mockResolvedValue(null);

      const result = await service.getDetails(hotelId.toString());

      expect(result.countryCode).toBeNull();
    });

    it('rejects a past check-in before reading availability', async () => {
      await expect(
        service.getDetails(hotelId.toString(), {
          checkInDate: '2000-01-01',
          checkOutDate: '2000-01-02',
        }),
      ).rejects.toMatchObject({ status: 400 });

      expect(availabilityModel.find).not.toHaveBeenCalled();
    });

    it('queries the half-open stay range for available nights only', async () => {
      availabilityModel.find.mockReturnValue(queryChain([]));

      const result = await service.getDetails(hotelId.toString(), stay);

      expect(availabilityModel.find).toHaveBeenCalledWith({
        hotelId,
        localDate: { $gte: '2099-01-01', $lt: '2099-01-03' },
        status: AvailabilityStatus.AVAILABLE,
      });
      expect(roomModel.find).not.toHaveBeenCalled();
      expect(result.availableRooms).toEqual([]);
    });

    it('asks only for active rooms covering every night and totals their prices', async () => {
      const fullRoom = new Types.ObjectId();
      const partialRoom = new Types.ObjectId();
      availabilityModel.find.mockReturnValue(
        queryChain([
          { roomId: fullRoom, localDate: '2099-01-01', priceMinor: 9000 },
          { roomId: partialRoom, localDate: '2099-01-01', priceMinor: 5000 },
          { roomId: fullRoom, localDate: '2099-01-02', priceMinor: 11000 },
        ]),
      );
      roomModel.find.mockReturnValue(
        queryChain([
          {
            _id: fullRoom,
            roomNumber: '101',
            roomType: 'DOUBLE',
            maxOccupancy: 2,
            amenities: [],
            images: [],
            currency: 'USD',
          },
        ]),
      );

      const result = await service.getDetails(hotelId.toString(), stay);

      expect(roomModel.find).toHaveBeenCalledWith({
        _id: { $in: [fullRoom.toString()] },
        hotelId,
        status: RoomStatus.ACTIVE,
        deletedAt: null,
      });
      expect(result.availableRooms?.[0]).toEqual(
        expect.objectContaining({
          id: fullRoom.toString(),
          nightCount: 2,
          totalMinor: 20000,
          nights: [
            { localDate: '2099-01-01', priceMinor: 9000 },
            { localDate: '2099-01-02', priceMinor: 11000 },
          ],
        }),
      );
    });
  });
});
