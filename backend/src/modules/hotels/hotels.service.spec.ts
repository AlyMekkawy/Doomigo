import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { ImageMimeType } from '../../common/schemas/image.schema';
import { StorageService } from '../../common/media/storage.service';
import { MAX_IMAGES_PER_ENTITY } from '../../config/business.constants';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { UsersService } from '../users/users.service';
import { CreateHotelDto } from './dto/create-hotel.dto';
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

    it('rejects more photos than the limit (GEN-08)', async () => {
      const photos = Array.from({ length: MAX_IMAGES_PER_ENTITY + 1 }, () => ({ buffer: PNG }));

      const response = await failureDetails(service.create(dto, photos));

      expect(response.code).toBe('IMAGE_LIMIT_REACHED');
      expect(storageService.save).not.toHaveBeenCalled();
    });

    it('rejects WEBP photos: only JPG and PNG are accepted (GEN-08)', async () => {
      const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]);

      const response = await failureDetails(service.create(dto, [{ buffer: webp }]));

      expect(response.code).toBe('VALIDATION_FAILED');
      expect(response.details.photos).toEqual(['Only JPG or PNG images are allowed']);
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
      ).rejects.toMatchObject({
        status: 400,
        response: expect.objectContaining({ code: 'IMAGE_LIMIT_REACHED' }),
      });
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

  describe('createRoom (HTL-03)', () => {
    const hotelObjectId = new Types.ObjectId();
    const hotelId = hotelObjectId.toString();
    const moderatorId = new Types.ObjectId().toString();
    const dto = {
      roomNumber: '101',
      roomType: 'DOUBLE',
      bedCount: 2,
      maxOccupancy: 3,
      basePriceMinor: 12000,
    };

    beforeEach(() => {
      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      model.findOne.mockReturnValue(
        queryChain({ _id: hotelObjectId, timeZone: 'Africa/Cairo' }),
      );
    });

    it('creates an active room in the booking currency for the managed hotel', async () => {
      const roomId = new Types.ObjectId();
      const now = new Date();
      roomModel.create.mockResolvedValue({
        _id: roomId,
        hotelId: hotelObjectId,
        ...dto,
        currency: 'USD',
        status: RoomStatus.ACTIVE,
        createdAt: now,
        updatedAt: now,
      });

      const room = await service.createRoom(hotelId, moderatorId, dto);

      expect(roomModel.create).toHaveBeenCalledWith({
        hotelId: hotelObjectId,
        ...dto,
        currency: 'USD',
      });
      expect(room).toEqual({
        id: roomId.toString(),
        hotelId,
        ...dto,
        currency: 'USD',
        status: RoomStatus.ACTIVE,
        createdAt: now,
        updatedAt: now,
      });
    });

    it('reports a duplicate room number as ROOM_NUMBER_TAKEN', async () => {
      roomModel.create.mockRejectedValue({ code: 11000 });

      await expect(service.createRoom(hotelId, moderatorId, dto)).rejects.toMatchObject({
        response: { statusCode: 409, code: 'ROOM_NUMBER_TAKEN' },
      });
    });

    it('rethrows other failures', async () => {
      const failure = new Error('db down');
      roomModel.create.mockRejectedValue(failure);

      await expect(service.createRoom(hotelId, moderatorId, dto)).rejects.toBe(failure);
    });

    it("rejects a moderator of another hotel before creating anything", async () => {
      usersService.findAssignedProviderId.mockResolvedValue(new Types.ObjectId().toString());

      await expect(service.createRoom(hotelId, moderatorId, dto)).rejects.toMatchObject({
        response: { statusCode: 403, code: 'FORBIDDEN' },
      });
      expect(roomModel.create).not.toHaveBeenCalled();
    });

    it('rejects an inactive hotel', async () => {
      model.findOne.mockReturnValue(queryChain(null));

      await expect(service.createRoom(hotelId, moderatorId, dto)).rejects.toMatchObject({
        response: { statusCode: 404, code: 'NOT_FOUND' },
      });
      expect(roomModel.create).not.toHaveBeenCalled();
    });
  });

  describe('createRoomAvailability (HTL-04)', () => {
    const hotelObjectId = new Types.ObjectId();
    const hotelId = hotelObjectId.toString();
    const roomObjectId = new Types.ObjectId();
    const roomId = roomObjectId.toString();
    const moderatorId = new Types.ObjectId().toString();
    const dto = { startDate: '2099-01-30', endDate: '2099-02-02' };
    const execResolving = (value: unknown) => ({ exec: jest.fn().mockResolvedValue(value) });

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
      availabilityModel.deleteMany.mockReturnValue(execResolving({}));
    });

    it('inserts one available night per date, end date included, at the room price', async () => {
      const result = await service.createRoomAvailability(hotelId, roomId, moderatorId, dto);

      expect(result).toEqual({
        hotelId,
        roomId,
        startDate: '2099-01-30',
        endDate: '2099-02-02',
        nightCount: 4,
        priceMinor: 9000,
        currency: 'USD',
      });
      const inserted = availabilityModel.insertMany.mock.calls[0][0] as Record<string, unknown>[];
      expect(inserted.map((night) => night.localDate)).toEqual([
        '2099-01-30',
        '2099-01-31',
        '2099-02-01',
        '2099-02-02',
      ]);
      expect(inserted.every((night) => night.priceMinor === 9000 && night.currency === 'USD')).toBe(
        true,
      );
    });

    it('rejects an overlap before inserting anything', async () => {
      availabilityModel.exists.mockReturnValue(execResolving({ _id: new Types.ObjectId() }));

      await expect(
        service.createRoomAvailability(hotelId, roomId, moderatorId, dto),
      ).rejects.toMatchObject({ response: { statusCode: 409, code: 'AVAILABILITY_OVERLAP' } });
      expect(availabilityModel.insertMany).not.toHaveBeenCalled();
    });

    it('undoes its own inserts and reports an overlap when a concurrent request wins', async () => {
      availabilityModel.insertMany.mockRejectedValue({ code: 11000 });

      await expect(
        service.createRoomAvailability(hotelId, roomId, moderatorId, dto),
      ).rejects.toMatchObject({ response: { code: 'AVAILABILITY_OVERLAP' } });
      expect(availabilityModel.deleteMany).toHaveBeenCalledTimes(1);
    });

    it('rethrows other insert failures after cleaning up', async () => {
      const failure = new Error('db down');
      availabilityModel.insertMany.mockRejectedValue(failure);

      await expect(
        service.createRoomAvailability(hotelId, roomId, moderatorId, dto),
      ).rejects.toBe(failure);
      expect(availabilityModel.deleteMany).toHaveBeenCalledTimes(1);
    });

    it('rejects a start date in the past', async () => {
      await expect(
        service.createRoomAvailability(hotelId, roomId, moderatorId, {
          startDate: '2000-01-01',
          endDate: '2000-01-02',
        }),
      ).rejects.toMatchObject({ response: { code: 'VALIDATION_FAILED' } });
      expect(availabilityModel.insertMany).not.toHaveBeenCalled();
    });

    it('rejects a range longer than the limit', async () => {
      await expect(
        service.createRoomAvailability(hotelId, roomId, moderatorId, {
          startDate: '2099-01-01',
          endDate: '2100-01-02',
        }),
      ).rejects.toMatchObject({ response: { code: 'VALIDATION_FAILED' } });
    });

    it('rejects an unknown or malformed room', async () => {
      roomModel.findOne.mockReturnValue(queryChain(null));
      await expect(
        service.createRoomAvailability(hotelId, roomId, moderatorId, dto),
      ).rejects.toMatchObject({ response: { statusCode: 404 } });

      await expect(
        service.createRoomAvailability(hotelId, 'bad', moderatorId, dto),
      ).rejects.toMatchObject({ response: { statusCode: 404 } });
    });

    it("rejects another hotel's moderator before touching rooms", async () => {
      usersService.findAssignedProviderId.mockResolvedValue(new Types.ObjectId().toString());

      await expect(
        service.createRoomAvailability(hotelId, roomId, moderatorId, dto),
      ).rejects.toMatchObject({ response: { statusCode: 403 } });
      expect(roomModel.findOne).not.toHaveBeenCalled();
    });
  });

  describe('updateRoom (HTL-05)', () => {
    const hotelObjectId = new Types.ObjectId();
    const hotelId = hotelObjectId.toString();
    const roomObjectId = new Types.ObjectId();
    const roomId = roomObjectId.toString();
    const moderatorId = new Types.ObjectId().toString();
    const execResolving = (value: unknown) => ({ exec: jest.fn().mockResolvedValue(value) });
    const stored = {
      _id: roomObjectId,
      hotelId: hotelObjectId,
      roomNumber: '101',
      roomType: 'DOUBLE',
      bedCount: 2,
      maxOccupancy: 3,
      basePriceMinor: 15000,
      currency: 'USD',
      status: RoomStatus.ACTIVE,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    beforeEach(() => {
      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      model.findOne.mockReturnValue(queryChain({ _id: hotelObjectId, timeZone: 'Africa/Cairo' }));
      roomModel.findOne.mockReturnValue(
        queryChain({ _id: roomObjectId, basePriceMinor: 9000, currency: 'USD' }),
      );
      roomModel.findOneAndUpdate.mockReturnValue(execResolving(stored));
      availabilityModel.updateMany.mockReturnValue(execResolving({ modifiedCount: 4 }));
    });

    it('rejects an empty update before any lookup', async () => {
      await expect(service.updateRoom(hotelId, roomId, moderatorId, {})).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED' },
      });
      expect(usersService.findAssignedProviderId).not.toHaveBeenCalled();
    });

    it('sets only the fields sent and does not reprice without a price', async () => {
      const room = await service.updateRoom(hotelId, roomId, moderatorId, { bedCount: 2 });

      expect(roomModel.findOneAndUpdate.mock.calls[0][1]).toEqual({ $set: { bedCount: 2 } });
      expect(availabilityModel.updateMany).not.toHaveBeenCalled();
      expect(room).toEqual(expect.objectContaining({ id: roomId, repricedNights: 0 }));
    });

    it('reprices only unreserved nights from today when the price changes', async () => {
      const room = await service.updateRoom(hotelId, roomId, moderatorId, { basePriceMinor: 15000 });

      const [filter, update] = availabilityModel.updateMany.mock.calls[0] as [
        { roomId: Types.ObjectId; localDate: { $gte: string }; status: { $in: AvailabilityStatus[] } },
        unknown,
      ];
      expect(filter.roomId).toEqual(roomObjectId);
      expect(filter.localDate.$gte).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(filter.status.$in).toEqual([AvailabilityStatus.AVAILABLE, AvailabilityStatus.BLOCKED]);
      expect(update).toEqual({ $set: { priceMinor: 15000 } });
      expect(room.repricedNights).toBe(4);
    });

    it('reports a room that disappeared during the update', async () => {
      roomModel.findOneAndUpdate.mockReturnValue(execResolving(null));

      await expect(
        service.updateRoom(hotelId, roomId, moderatorId, { bedCount: 2 }),
      ).rejects.toMatchObject({ response: { statusCode: 404 } });
    });

    it('rejects another hotel moderator and an unknown room', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(new Types.ObjectId().toString());
      await expect(
        service.updateRoom(hotelId, roomId, moderatorId, { bedCount: 2 }),
      ).rejects.toMatchObject({ response: { statusCode: 403 } });

      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      roomModel.findOne.mockReturnValue(queryChain(null));
      await expect(
        service.updateRoom(hotelId, roomId, moderatorId, { bedCount: 2 }),
      ).rejects.toMatchObject({ response: { statusCode: 404 } });
    });
  });

  describe('updateRoomAvailability (HTL-05)', () => {
    const hotelObjectId = new Types.ObjectId();
    const hotelId = hotelObjectId.toString();
    const roomObjectId = new Types.ObjectId();
    const roomId = roomObjectId.toString();
    const moderatorId = new Types.ObjectId().toString();
    const range = { startDate: '2099-01-10', endDate: '2099-01-12' };
    const execResolving = (value: unknown) => ({ exec: jest.fn().mockResolvedValue(value) });

    beforeEach(() => {
      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      model.findOne.mockReturnValue(queryChain({ _id: hotelObjectId, timeZone: 'Africa/Cairo' }));
      roomModel.findOne.mockReturnValue(
        queryChain({ _id: roomObjectId, basePriceMinor: 9000, currency: 'USD' }),
      );
      availabilityModel.find.mockReturnValue(queryChain([]));
      availabilityModel.deleteMany.mockReturnValue(execResolving({ deletedCount: 3 }));
      availabilityModel.updateMany.mockReturnValue(execResolving({ modifiedCount: 2 }));
    });

    it('removes only available and blocked nights when none is reserved', async () => {
      const result = await service.updateRoomAvailability(hotelId, roomId, moderatorId, {
        ...range,
        remove: true,
      });

      const [filter] = availabilityModel.deleteMany.mock.calls[0] as [
        { status: { $in: AvailabilityStatus[] }; localDate: { $gte: string; $lte: string } },
      ];
      expect(filter.status.$in).toEqual([AvailabilityStatus.AVAILABLE, AvailabilityStatus.BLOCKED]);
      expect(filter.localDate).toEqual({ $gte: range.startDate, $lte: range.endDate });
      expect(result).toEqual({ hotelId, roomId, ...range, removedNights: 3, repricedNights: 0 });
    });

    it('refuses to remove a range with held or booked nights and deletes nothing', async () => {
      availabilityModel.find.mockReturnValue(
        queryChain([{ localDate: '2099-01-10' }, { localDate: '2099-01-12' }]),
      );

      await expect(
        service.updateRoomAvailability(hotelId, roomId, moderatorId, { ...range, remove: true }),
      ).rejects.toMatchObject({
        response: {
          statusCode: 409,
          code: 'ROOM_HAS_FUTURE_BOOKINGS',
          message: expect.stringContaining('2099-01-10, 2099-01-12'),
        },
      });
      expect(availabilityModel.deleteMany).not.toHaveBeenCalled();
    });

    it('reprices only available and blocked nights, without checking reservations', async () => {
      const result = await service.updateRoomAvailability(hotelId, roomId, moderatorId, {
        ...range,
        priceMinor: 15000,
      });

      const [filter, update] = availabilityModel.updateMany.mock.calls[0] as [
        { status: { $in: AvailabilityStatus[] } },
        unknown,
      ];
      expect(filter.status.$in).toEqual([AvailabilityStatus.AVAILABLE, AvailabilityStatus.BLOCKED]);
      expect(update).toEqual({ $set: { priceMinor: 15000 } });
      expect(availabilityModel.find).not.toHaveBeenCalled();
      expect(result).toEqual({ hotelId, roomId, ...range, removedNights: 0, repricedNights: 2 });
    });

    it('requires exactly one of remove and priceMinor', async () => {
      await expect(
        service.updateRoomAvailability(hotelId, roomId, moderatorId, range),
      ).rejects.toMatchObject({ response: { code: 'VALIDATION_FAILED' } });
      await expect(
        service.updateRoomAvailability(hotelId, roomId, moderatorId, {
          ...range,
          remove: true,
          priceMinor: 100,
        }),
      ).rejects.toMatchObject({ response: { code: 'VALIDATION_FAILED' } });
    });

    it('rejects a start date in the past', async () => {
      await expect(
        service.updateRoomAvailability(hotelId, roomId, moderatorId, {
          startDate: '2000-01-01',
          endDate: '2000-01-02',
          remove: true,
        }),
      ).rejects.toMatchObject({ response: { code: 'VALIDATION_FAILED' } });
      expect(availabilityModel.deleteMany).not.toHaveBeenCalled();
    });

    it("rejects another hotel's moderator and an unknown room", async () => {
      usersService.findAssignedProviderId.mockResolvedValue(new Types.ObjectId().toString());
      await expect(
        service.updateRoomAvailability(hotelId, roomId, moderatorId, { ...range, remove: true }),
      ).rejects.toMatchObject({ response: { statusCode: 403 } });

      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      roomModel.findOne.mockReturnValue(queryChain(null));
      await expect(
        service.updateRoomAvailability(hotelId, roomId, moderatorId, { ...range, remove: true }),
      ).rejects.toMatchObject({ response: { statusCode: 404 } });
    });
  });
});
