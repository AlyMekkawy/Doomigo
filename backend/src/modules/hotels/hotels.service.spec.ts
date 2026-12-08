import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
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
  session: jest.fn().mockReturnThis(),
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
  // withTransaction (SCHEMA.md §10.1) runs the callback once and commits.
  const session = {
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    abortTransaction: jest.fn(),
    inTransaction: jest.fn(),
    endSession: jest.fn(),
  };
  const connection = { startSession: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    connection.startSession.mockResolvedValue(session);
    session.inTransaction.mockReturnValue(true);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HotelsService,
        { provide: getModelToken(Hotel.name), useValue: model },
        { provide: getModelToken(Room.name), useValue: roomModel },
        {
          provide: getModelToken(RoomAvailability.name),
          useValue: availabilityModel,
        },
        { provide: ReferenceDataService, useValue: referenceDataService },
        { provide: StorageService, useValue: storageService },
        { provide: UsersService, useValue: usersService },
        { provide: getConnectionToken(), useValue: connection },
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

      const names = await service.findNamesByIds([
        id.toString(),
        id.toString(),
        'bad',
      ]);

      expect(model.find).toHaveBeenCalledWith({
        _id: { $in: [id.toString()] },
      });
      expect(names).toEqual(new Map([[id.toString(), 'Nile Palace']]));
    });

    it('skips the query when there is no valid id', async () => {
      await expect(service.findNamesByIds(['bad'])).resolves.toEqual(new Map());
      expect(model.find).not.toHaveBeenCalled();
    });

    it('returns all active hotel summaries for findAllSummaries (BON-01)', async () => {
      const id = new Types.ObjectId();
      const query = {
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([{ _id: id, name: 'Nile Palace' }]),
      };
      model.find.mockReturnValue(query);

      const list = await service.findAllSummaries();
      expect(model.find).toHaveBeenCalledWith({ isActive: true });
      expect(list).toEqual([{ id: id.toString(), name: 'Nile Palace' }]);
    });
  });

  describe('assertManagedHotel (HTL-22, ACC-11)', () => {
    const hotelObjectId = new Types.ObjectId();
    const hotelId = hotelObjectId.toString();
    const moderatorId = new Types.ObjectId().toString();

    it("accepts the moderator's own active hotel", async () => {
      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      model.findOne.mockReturnValue(
        queryChain({ _id: hotelObjectId, timeZone: 'Africa/Cairo' }),
      );

      await expect(
        service.assertManagedHotel(hotelId, moderatorId),
      ).resolves.toBeUndefined();
      expect(usersService.findAssignedProviderId).toHaveBeenCalledWith(
        moderatorId,
        'HOTEL',
      );
      expect(model.findOne).toHaveBeenCalledWith({
        _id: hotelId,
        isActive: true,
      });
    });

    it('rejects a moderator of another hotel with 403 without reading the hotel', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(
        new Types.ObjectId().toString(),
      );

      await expect(
        service.assertManagedHotel(hotelId, moderatorId),
      ).rejects.toMatchObject({
        response: { statusCode: 403, code: 'FORBIDDEN' },
      });
      expect(model.findOne).not.toHaveBeenCalled();
    });

    it("rejects the moderator's deactivated hotel with 404", async () => {
      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      model.findOne.mockReturnValue(queryChain(null));

      await expect(
        service.assertManagedHotel(hotelId, moderatorId),
      ).rejects.toMatchObject({
        response: { statusCode: 404, code: 'NOT_FOUND' },
      });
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
      images: ((fields.images ?? []) as Record<string, unknown>[]).map(
        (image) => ({
          _id: new Types.ObjectId(),
          ...image,
        }),
      ),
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
      storageService.save.mockResolvedValue({
        url: '/api/uploads/k.png',
        storageKey: 'k.png',
      });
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
      await service.create(
        Object.assign({}, dto, { timeZone: 'Europe/Paris' }),
        [],
      );

      expect(model.create).toHaveBeenCalledWith(
        expect.objectContaining({ timeZone: 'Europe/Paris' }),
      );
    });

    it('rejects an unknown city before storing anything', async () => {
      referenceDataService.findCityById.mockResolvedValue(null);

      const response = await failureDetails(
        service.create(dto, [{ buffer: PNG }]),
      );

      expect(response.code).toBe('VALIDATION_FAILED');
      expect(response.details.cityId).toHaveLength(1);
      expect(storageService.save).not.toHaveBeenCalled();
    });

    it('rejects when neither the request nor the city has a time zone', async () => {
      referenceDataService.findCityById.mockResolvedValue({
        ...cairo,
        timeZone: null,
      });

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
      const photos = Array.from({ length: MAX_IMAGES_PER_ENTITY + 1 }, () => ({
        buffer: PNG,
      }));

      const response = await failureDetails(service.create(dto, photos));

      expect(response.code).toBe('IMAGE_LIMIT_REACHED');
      expect(storageService.save).not.toHaveBeenCalled();
    });

    it('rejects WEBP photos: only JPG and PNG are accepted (GEN-08)', async () => {
      const webp = Buffer.concat([
        Buffer.from('RIFF'),
        Buffer.alloc(4),
        Buffer.from('WEBP'),
      ]);

      const response = await failureDetails(
        service.create(dto, [{ buffer: webp }]),
      );

      expect(response.code).toBe('VALIDATION_FAILED');
      expect(response.details.photos).toEqual([
        'Only JPG or PNG images are allowed',
      ]);
      expect(storageService.save).not.toHaveBeenCalled();
    });

    it('deletes stored photos when the hotel cannot be saved', async () => {
      const failure = new Error('insert failed');
      model.create.mockRejectedValue(failure);

      await expect(service.create(dto, [{ buffer: PNG }])).rejects.toBe(
        failure,
      );

      expect(storageService.delete).toHaveBeenCalledWith('k.png');
    });

    it('deletes earlier photos when a later one cannot be stored', async () => {
      const failure = new Error('disk full');
      storageService.save
        .mockResolvedValueOnce({
          url: '/api/uploads/k.png',
          storageKey: 'k.png',
        })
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

      await expect(service.create(dto, [{ buffer: PNG }])).rejects.toBe(
        failure,
      );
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
    const secondImage = {
      ...firstImage,
      _id: new Types.ObjectId(),
      storageKey: 'second.png',
    };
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
      storageService.save.mockResolvedValue({
        url: '/api/uploads/new.png',
        storageKey: 'new.png',
      });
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
      await service.updateHotel(
        hotelId,
        moderatorId,
        { name: 'Nile Grand' },
        [],
      );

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

      const result = await service.updateHotel(
        hotelId,
        moderatorId,
        { cityId: 'paris' },
        [],
      );
      expect(updateArguments()[1].$set).toEqual({
        cityId: 'paris',
        timeZone: 'Europe/Paris',
      });
      expect(result.countryCode).toBe('FR');

      model.findOneAndUpdate.mockClear();
      await service.updateHotel(
        hotelId,
        moderatorId,
        { cityId: 'paris', timeZone: 'Asia/Tokyo' },
        [],
      );
      expect(updateArguments()[1].$set).toEqual({
        cityId: 'paris',
        timeZone: 'Asia/Tokyo',
      });
    });

    it('rejects a time zone without a city before any write', async () => {
      await expect(
        service.updateHotel(
          hotelId,
          moderatorId,
          { timeZone: 'Asia/Tokyo' },
          [],
        ),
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
      const photos = Array.from({ length: MAX_IMAGES_PER_ENTITY - 1 }, () => ({
        buffer: PNG,
      }));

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
      model.findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue(hotel),
      });
      referenceDataService.findCityById.mockResolvedValue({
        id: 'cairo',
        countryCode: 'EG',
        timeZone: 'Africa/Cairo',
      });
    });

    it('rejects a malformed id without querying', async () => {
      await expect(service.getDetails('bad')).rejects.toMatchObject({
        status: 404,
      });

      expect(model.findOne).not.toHaveBeenCalled();
    });

    it('looks up active hotels only and reports a miss as 404', async () => {
      model.findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      });

      await expect(
        service.getDetails(hotelId.toString()),
      ).rejects.toMatchObject({ status: 404 });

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

    // HTL-18: only an unexpired hold blocks a night, so a HELD night whose hold has ended counts
    // as free, like an AVAILABLE one.
    it('queries the half-open stay range for free nights only (available, or held by an ended hold)', async () => {
      availabilityModel.find.mockReturnValue(queryChain([]));

      const result = await service.getDetails(hotelId.toString(), stay);

      expect(availabilityModel.find).toHaveBeenCalledWith({
        hotelId,
        localDate: { $gte: '2099-01-01', $lt: '2099-01-03' },
        $or: [
          { status: AvailabilityStatus.AVAILABLE },
          {
            status: AvailabilityStatus.HELD,
            heldUntil: { $lte: expect.any(Date) },
          },
        ],
      });
      expect(roomModel.find).not.toHaveBeenCalled();
      expect(result.availableRooms).toEqual({
        items: [],
        page: 1,
        limit: 10,
        total: 0,
      });
    });

    // HTL-15 / HTL-16: the total is nights x the room's price per night.
    it('asks only for active rooms covering every night and totals nights x the price per night', async () => {
      const fullRoom = new Types.ObjectId();
      const partialRoom = new Types.ObjectId();
      availabilityModel.find.mockReturnValue(
        queryChain([
          { roomId: fullRoom, localDate: '2099-01-01' },
          { roomId: partialRoom, localDate: '2099-01-01' },
          { roomId: fullRoom, localDate: '2099-01-02' },
        ]),
      );
      roomModel.find.mockReturnValue(
        queryChain([
          {
            _id: fullRoom,
            roomNumber: '101',
            roomType: 'DOUBLE',
            bedCount: 1,
            maxOccupancy: 2,
            basePriceMinor: 10000,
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
      expect(result.availableRooms?.items[0]).toEqual(
        expect.objectContaining({
          id: fullRoom.toString(),
          bedCount: 1,
          maxOccupancy: 2,
          pricePerNightMinor: 10000,
          nightCount: 2,
          totalMinor: 20000,
          nights: [
            { localDate: '2099-01-01', priceMinor: 10000 },
            { localDate: '2099-01-02', priceMinor: 10000 },
          ],
        }),
      );
    });

    describe('listAvailableRooms (GET /api/hotels/:id/rooms/available, HTL-15)', () => {
      const room = (id: Types.ObjectId, roomNumber: string) => ({
        _id: id,
        roomNumber,
        roomType: 'DOUBLE',
        bedCount: 1,
        maxOccupancy: 2,
        basePriceMinor: 10000,
        amenities: [],
        images: [],
        currency: 'USD',
      });

      it('pages the same free rooms the details list, with the stay', async () => {
        const ids = [
          new Types.ObjectId(),
          new Types.ObjectId(),
          new Types.ObjectId(),
        ];
        const nights = ids.flatMap((roomId) => [
          { roomId, localDate: '2099-01-01' },
          { roomId, localDate: '2099-01-02' },
        ]);
        availabilityModel.find.mockReturnValue(queryChain(nights));
        roomModel.find.mockReturnValue(
          queryChain(ids.map((id, i) => room(id, `10${i}`))),
        );
        const all = (await service.getDetails(hotelId.toString(), stay))
          .availableRooms!;

        availabilityModel.find.mockReturnValue(queryChain(nights));
        roomModel.find.mockReturnValue(
          queryChain(ids.map((id, i) => room(id, `10${i}`))),
        );
        const page = await service.listAvailableRooms(
          hotelId.toString(),
          stay,
          2,
          2,
        );

        expect(page).toEqual({
          hotelId: hotelId.toString(),
          checkInDate: '2099-01-01',
          checkOutDate: '2099-01-03',
          nightCount: 2,
          items: all.items.slice(2, 4),
          page: 2,
          limit: 2,
          total: 3,
        });
      });

      it('answers like the details for an unknown, malformed or inactive hotel and a past check-in', async () => {
        await expect(
          service.listAvailableRooms('bad', stay, 1, 10),
        ).rejects.toMatchObject({ status: 404 });

        await expect(
          service.listAvailableRooms(
            hotelId.toString(),
            { checkInDate: '2000-01-01', checkOutDate: '2000-01-02' },
            1,
            10,
          ),
        ).rejects.toMatchObject({ status: 400 });

        model.findOne.mockReturnValue({
          exec: jest.fn().mockResolvedValue(null),
        });
        await expect(
          service.listAvailableRooms(hotelId.toString(), stay, 1, 10),
        ).rejects.toMatchObject({ status: 404 });
        expect(model.findOne).toHaveBeenLastCalledWith({
          _id: hotelId.toString(),
          isActive: true,
        });
        expect(availabilityModel.find).not.toHaveBeenCalled();
      });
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
        images: [],
      });
      expect(room).toEqual({
        id: roomId.toString(),
        hotelId,
        ...dto,
        currency: 'USD',
        images: [],
        status: RoomStatus.ACTIVE,
        createdAt: now,
        updatedAt: now,
      });
    });

    it('stores sniffed photos with the room and never returns the storage key (GEN-08)', async () => {
      storageService.save.mockResolvedValue({
        url: '/api/uploads/r.png',
        storageKey: 'r.png',
      });
      roomModel.create.mockImplementation((fields: Record<string, unknown>) =>
        Promise.resolve({
          _id: new Types.ObjectId(),
          ...fields,
          status: RoomStatus.ACTIVE,
        }),
      );

      const room = await service.createRoom(hotelId, moderatorId, dto, [
        { buffer: PNG },
      ]);

      expect(storageService.save).toHaveBeenCalledWith(PNG, ImageMimeType.PNG);
      expect(roomModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          images: [
            expect.objectContaining({
              url: '/api/uploads/r.png',
              storageKey: 'r.png',
              mimeType: ImageMimeType.PNG,
              sizeBytes: PNG.length,
            }),
          ],
        }),
      );
      expect(room.images).toEqual([
        expect.objectContaining({
          url: '/api/uploads/r.png',
          mimeType: ImageMimeType.PNG,
        }),
      ]);
      expect(room.images[0]).not.toHaveProperty('storageKey');
    });

    it('stores nothing when a photo is not a JPG or PNG', async () => {
      await expect(
        service.createRoom(hotelId, moderatorId, dto, [
          { buffer: PNG },
          { buffer: Buffer.from('not an image') },
        ]),
      ).rejects.toMatchObject({
        response: {
          code: 'VALIDATION_FAILED',
          details: { photos: expect.any(Array) },
        },
      });
      expect(storageService.save).not.toHaveBeenCalled();
      expect(roomModel.create).not.toHaveBeenCalled();
    });

    it('rejects more photos than the limit before storing any', async () => {
      const photos = Array.from({ length: MAX_IMAGES_PER_ENTITY + 1 }, () => ({
        buffer: PNG,
      }));

      await expect(
        service.createRoom(hotelId, moderatorId, dto, photos),
      ).rejects.toMatchObject({
        response: { statusCode: 400, code: 'IMAGE_LIMIT_REACHED' },
      });
      expect(storageService.save).not.toHaveBeenCalled();
      expect(roomModel.create).not.toHaveBeenCalled();
    });

    it('reports a duplicate room number as ROOM_NUMBER_TAKEN', async () => {
      roomModel.create.mockRejectedValue({ code: 11000 });

      await expect(
        service.createRoom(hotelId, moderatorId, dto),
      ).rejects.toMatchObject({
        response: { statusCode: 409, code: 'ROOM_NUMBER_TAKEN' },
      });
    });

    it('deletes the stored photos when the room number is taken', async () => {
      storageService.save.mockResolvedValue({
        url: '/api/uploads/r.png',
        storageKey: 'r.png',
      });
      storageService.delete.mockResolvedValue(undefined);
      roomModel.create.mockRejectedValue({ code: 11000 });

      await expect(
        service.createRoom(hotelId, moderatorId, dto, [{ buffer: PNG }]),
      ).rejects.toMatchObject({ response: { code: 'ROOM_NUMBER_TAKEN' } });
      expect(storageService.delete).toHaveBeenCalledWith('r.png');
    });

    it('rethrows other failures', async () => {
      const failure = new Error('db down');
      roomModel.create.mockRejectedValue(failure);

      await expect(service.createRoom(hotelId, moderatorId, dto)).rejects.toBe(
        failure,
      );
    });

    it('rejects a moderator of another hotel before creating anything', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(
        new Types.ObjectId().toString(),
      );

      await expect(
        service.createRoom(hotelId, moderatorId, dto, [{ buffer: PNG }]),
      ).rejects.toMatchObject({
        response: { statusCode: 403, code: 'FORBIDDEN' },
      });
      expect(storageService.save).not.toHaveBeenCalled();
      expect(roomModel.create).not.toHaveBeenCalled();
    });

    it('rejects an inactive hotel', async () => {
      model.findOne.mockReturnValue(queryChain(null));

      await expect(
        service.createRoom(hotelId, moderatorId, dto),
      ).rejects.toMatchObject({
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
    const execResolving = (value: unknown) => ({
      exec: jest.fn().mockResolvedValue(value),
    });

    beforeEach(() => {
      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      model.findOne.mockReturnValue(
        queryChain({ _id: hotelObjectId, timeZone: 'Africa/Cairo' }),
      );
      roomModel.findOne.mockReturnValue(
        queryChain({
          _id: roomObjectId,
          basePriceMinor: 9000,
          currency: 'USD',
        }),
      );
      availabilityModel.exists.mockReturnValue(execResolving(null));
      availabilityModel.insertMany.mockResolvedValue([]);
      availabilityModel.deleteMany.mockReturnValue(execResolving({}));
    });

    it('inserts one available night per date, end date included, at the room price', async () => {
      const result = await service.createRoomAvailability(
        hotelId,
        roomId,
        moderatorId,
        dto,
      );

      expect(result).toEqual({
        hotelId,
        roomId,
        startDate: '2099-01-30',
        endDate: '2099-02-02',
        nightCount: 4,
        priceMinor: 9000,
        currency: 'USD',
      });
      const inserted = availabilityModel.insertMany.mock.calls[0][0] as Record<
        string,
        unknown
      >[];
      expect(inserted.map((night) => night.localDate)).toEqual([
        '2099-01-30',
        '2099-01-31',
        '2099-02-01',
        '2099-02-02',
      ]);
      expect(
        inserted.every(
          (night) => night.priceMinor === 9000 && night.currency === 'USD',
        ),
      ).toBe(true);
    });

    it('rejects an overlap before inserting anything', async () => {
      availabilityModel.exists.mockReturnValue(
        execResolving({ _id: new Types.ObjectId() }),
      );

      await expect(
        service.createRoomAvailability(hotelId, roomId, moderatorId, dto),
      ).rejects.toMatchObject({
        response: { statusCode: 409, code: 'AVAILABILITY_OVERLAP' },
      });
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
      usersService.findAssignedProviderId.mockResolvedValue(
        new Types.ObjectId().toString(),
      );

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
    const execResolving = (value: unknown) => ({
      exec: jest.fn().mockResolvedValue(value),
    });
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
      model.findOne.mockReturnValue(
        queryChain({ _id: hotelObjectId, timeZone: 'Africa/Cairo' }),
      );
      roomModel.findOne.mockReturnValue(
        queryChain({
          _id: roomObjectId,
          basePriceMinor: 9000,
          currency: 'USD',
        }),
      );
      roomModel.findOneAndUpdate.mockReturnValue(execResolving(stored));
      availabilityModel.updateMany.mockReturnValue(
        execResolving({ modifiedCount: 4 }),
      );
    });

    it('rejects an empty update before any lookup', async () => {
      await expect(
        service.updateRoom(hotelId, roomId, moderatorId, {}),
      ).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED' },
      });
      expect(usersService.findAssignedProviderId).not.toHaveBeenCalled();
    });

    it('sets only the fields sent and does not reprice without a price', async () => {
      const room = await service.updateRoom(hotelId, roomId, moderatorId, {
        bedCount: 2,
      });

      expect(roomModel.findOneAndUpdate.mock.calls[0][1]).toEqual({
        $set: { bedCount: 2 },
      });
      expect(availabilityModel.updateMany).not.toHaveBeenCalled();
      expect(room).toEqual(
        expect.objectContaining({ id: roomId, repricedNights: 0 }),
      );
    });

    it('reprices only unreserved nights from today when the price changes', async () => {
      const room = await service.updateRoom(hotelId, roomId, moderatorId, {
        basePriceMinor: 15000,
      });

      const [filter, update] = availabilityModel.updateMany.mock.calls[0] as [
        {
          roomId: Types.ObjectId;
          localDate: { $gte: string };
          status: { $in: AvailabilityStatus[] };
        },
        unknown,
      ];
      expect(filter.roomId).toEqual(roomObjectId);
      expect(filter.localDate.$gte).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(filter.status.$in).toEqual([
        AvailabilityStatus.AVAILABLE,
        AvailabilityStatus.BLOCKED,
      ]);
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
      usersService.findAssignedProviderId.mockResolvedValue(
        new Types.ObjectId().toString(),
      );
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

  describe('getManagedRoom (GET /api/hotels/:id/rooms/:roomId, HTL-05)', () => {
    const hotelObjectId = new Types.ObjectId();
    const hotelId = hotelObjectId.toString();
    const roomObjectId = new Types.ObjectId();
    const roomId = roomObjectId.toString();
    const moderatorId = new Types.ObjectId().toString();
    const stored = {
      _id: roomObjectId,
      hotelId: hotelObjectId,
      roomNumber: '101',
      roomType: 'DOUBLE',
      bedCount: 2,
      maxOccupancy: 3,
      basePriceMinor: 15000,
      currency: 'USD',
      images: [],
      status: RoomStatus.INACTIVE,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    beforeEach(() => {
      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      model.findOne.mockReturnValue(
        queryChain({ _id: hotelObjectId, timeZone: 'Africa/Cairo' }),
      );
      roomModel.findOne.mockReturnValue(queryChain(stored));
    });

    it("returns the room, deactivated included, with its nights from the hotel's today as runs", async () => {
      availabilityModel.find.mockReturnValue(
        queryChain([
          { localDate: '2099-01-01', status: AvailabilityStatus.AVAILABLE },
          { localDate: '2099-01-02', status: AvailabilityStatus.AVAILABLE },
          { localDate: '2099-01-03', status: AvailabilityStatus.BOOKED },
          {
            localDate: '2099-01-04',
            status: AvailabilityStatus.BLOCKED,
            blockedReason: 'Paint',
          },
          {
            localDate: '2099-01-05',
            status: AvailabilityStatus.BLOCKED,
            blockedReason: 'Repairs',
          },
          { localDate: '2099-01-07', status: AvailabilityStatus.AVAILABLE },
        ]),
      );

      const room = await service.getManagedRoom(hotelId, roomId, moderatorId);

      expect(roomModel.findOne).toHaveBeenCalledWith({
        _id: roomId,
        hotelId: hotelObjectId,
        deletedAt: null,
      });
      const [filter] = availabilityModel.find.mock.calls[0] as [
        { roomId: Types.ObjectId; localDate: { $gte: string } },
      ];
      expect(filter.roomId).toEqual(roomObjectId);
      expect(filter.localDate.$gte).toBe(room.today);
      expect(room.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(room).toEqual(
        expect.objectContaining({
          id: roomId,
          roomNumber: '101',
          status: RoomStatus.INACTIVE,
          basePriceMinor: 15000,
        }),
      );
      expect(room.dateRanges).toEqual([
        {
          startDate: '2099-01-01',
          endDate: '2099-01-02',
          nightCount: 2,
          status: AvailabilityStatus.AVAILABLE,
          blockedReason: null,
        },
        {
          startDate: '2099-01-03',
          endDate: '2099-01-03',
          nightCount: 1,
          status: AvailabilityStatus.BOOKED,
          blockedReason: null,
        },
        {
          startDate: '2099-01-04',
          endDate: '2099-01-04',
          nightCount: 1,
          status: AvailabilityStatus.BLOCKED,
          blockedReason: 'Paint',
        },
        {
          startDate: '2099-01-05',
          endDate: '2099-01-05',
          nightCount: 1,
          status: AvailabilityStatus.BLOCKED,
          blockedReason: 'Repairs',
        },
        {
          startDate: '2099-01-07',
          endDate: '2099-01-07',
          nightCount: 1,
          status: AvailabilityStatus.AVAILABLE,
          blockedReason: null,
        },
      ]);
    });

    it('rejects another hotel moderator, a malformed id and an unknown or deleted room', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(
        new Types.ObjectId().toString(),
      );
      await expect(
        service.getManagedRoom(hotelId, roomId, moderatorId),
      ).rejects.toMatchObject({
        response: { statusCode: 403 },
      });

      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      await expect(
        service.getManagedRoom(hotelId, 'not-an-id', moderatorId),
      ).rejects.toMatchObject({
        response: { statusCode: 404 },
      });

      roomModel.findOne.mockReturnValue(queryChain(null));
      await expect(
        service.getManagedRoom(hotelId, roomId, moderatorId),
      ).rejects.toMatchObject({
        response: { statusCode: 404 },
      });
      expect(availabilityModel.find).not.toHaveBeenCalled();
    });
  });

  describe('updateRoomAvailability (HTL-05)', () => {
    const hotelObjectId = new Types.ObjectId();
    const hotelId = hotelObjectId.toString();
    const roomObjectId = new Types.ObjectId();
    const roomId = roomObjectId.toString();
    const moderatorId = new Types.ObjectId().toString();
    const range = { startDate: '2099-01-10', endDate: '2099-01-12' };
    const execResolving = (value: unknown) => ({
      exec: jest.fn().mockResolvedValue(value),
    });

    beforeEach(() => {
      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      model.findOne.mockReturnValue(
        queryChain({ _id: hotelObjectId, timeZone: 'Africa/Cairo' }),
      );
      roomModel.findOne.mockReturnValue(
        queryChain({
          _id: roomObjectId,
          basePriceMinor: 9000,
          currency: 'USD',
        }),
      );
      availabilityModel.find.mockReturnValue(queryChain([]));
      availabilityModel.deleteMany.mockReturnValue(
        execResolving({ deletedCount: 3 }),
      );
      availabilityModel.updateMany.mockReturnValue(
        execResolving({ modifiedCount: 2 }),
      );
    });

    it('removes only available and blocked nights when none is reserved', async () => {
      const result = await service.updateRoomAvailability(
        hotelId,
        roomId,
        moderatorId,
        {
          ...range,
          remove: true,
        },
      );

      const [filter] = availabilityModel.deleteMany.mock.calls[0] as [
        {
          status: { $in: AvailabilityStatus[] };
          localDate: { $gte: string; $lte: string };
        },
      ];
      expect(filter.status.$in).toEqual([
        AvailabilityStatus.AVAILABLE,
        AvailabilityStatus.BLOCKED,
      ]);
      expect(filter.localDate).toEqual({
        $gte: range.startDate,
        $lte: range.endDate,
      });
      expect(result).toEqual({
        hotelId,
        roomId,
        ...range,
        removedNights: 3,
        repricedNights: 0,
      });
      // The check and the delete share one transaction, so a hold meanwhile conflicts with it.
      expect(connection.startSession).toHaveBeenCalledTimes(1);
      expect(availabilityModel.deleteMany.mock.calls[0][1]).toEqual({
        session,
      });
      expect(session.commitTransaction).toHaveBeenCalled();
    });

    it('refuses to remove a range with held or booked nights and deletes nothing', async () => {
      availabilityModel.find.mockReturnValue(
        queryChain([{ localDate: '2099-01-10' }, { localDate: '2099-01-12' }]),
      );

      await expect(
        service.updateRoomAvailability(hotelId, roomId, moderatorId, {
          ...range,
          remove: true,
        }),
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
      const result = await service.updateRoomAvailability(
        hotelId,
        roomId,
        moderatorId,
        {
          ...range,
          priceMinor: 15000,
        },
      );

      const [filter, update] = availabilityModel.updateMany.mock.calls[0] as [
        { status: { $in: AvailabilityStatus[] } },
        unknown,
      ];
      expect(filter.status.$in).toEqual([
        AvailabilityStatus.AVAILABLE,
        AvailabilityStatus.BLOCKED,
      ]);
      expect(update).toEqual({ $set: { priceMinor: 15000 } });
      expect(availabilityModel.find).not.toHaveBeenCalled();
      expect(result).toEqual({
        hotelId,
        roomId,
        ...range,
        removedNights: 0,
        repricedNights: 2,
      });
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
      usersService.findAssignedProviderId.mockResolvedValue(
        new Types.ObjectId().toString(),
      );
      await expect(
        service.updateRoomAvailability(hotelId, roomId, moderatorId, {
          ...range,
          remove: true,
        }),
      ).rejects.toMatchObject({ response: { statusCode: 403 } });

      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      roomModel.findOne.mockReturnValue(queryChain(null));
      await expect(
        service.updateRoomAvailability(hotelId, roomId, moderatorId, {
          ...range,
          remove: true,
        }),
      ).rejects.toMatchObject({ response: { statusCode: 404 } });
    });
  });

  describe('block, unblock, deactivate and delete (HTL-06)', () => {
    const hotelObjectId = new Types.ObjectId();
    const hotelId = hotelObjectId.toString();
    const roomObjectId = new Types.ObjectId();
    const roomId = roomObjectId.toString();
    const moderatorId = new Types.ObjectId().toString();
    const range = { startDate: '2099-01-10', endDate: '2099-01-12' };
    const execResolving = (value: unknown) => ({
      session: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(value),
    });
    const EDITABLE = [AvailabilityStatus.AVAILABLE, AvailabilityStatus.BLOCKED];

    beforeEach(() => {
      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      model.findOne.mockReturnValue(
        queryChain({ _id: hotelObjectId, timeZone: 'Africa/Cairo' }),
      );
      roomModel.findOne.mockReturnValue(
        queryChain({
          _id: roomObjectId,
          basePriceMinor: 9000,
          currency: 'USD',
        }),
      );
      availabilityModel.find.mockReturnValue(queryChain([]));
      availabilityModel.updateMany.mockReturnValue(
        execResolving({ modifiedCount: 3 }),
      );
      availabilityModel.deleteMany.mockReturnValue(
        execResolving({ deletedCount: 2 }),
      );
      availabilityModel.exists.mockReturnValue(execResolving(null));
    });

    describe('blocking and unblocking a range', () => {
      it('blocks available nights (and re-blocks blocked ones, so a new reason replaces the old) in one transaction after checking reservations', async () => {
        const result = await service.updateRoomAvailability(
          hotelId,
          roomId,
          moderatorId,
          {
            ...range,
            status: 'BLOCKED',
            blockedReason: 'Renovation',
          },
        );

        const [filter, update, options] = availabilityModel.updateMany.mock
          .calls[0] as [
          { status: { $in: AvailabilityStatus[] } },
          { $set: Record<string, unknown> },
          unknown,
        ];
        expect(filter.status).toEqual({ $in: EDITABLE });
        expect(update.$set).toEqual({
          status: AvailabilityStatus.BLOCKED,
          blockedReason: 'Renovation',
        });
        expect(options).toEqual({ session });
        expect(availabilityModel.find).toHaveBeenCalledTimes(1);
        expect(session.commitTransaction).toHaveBeenCalled();
        expect(result).toEqual({
          hotelId,
          roomId,
          ...range,
          status: 'BLOCKED',
          updatedNights: 3,
        });
      });

      it('stores a null reason when none is given', async () => {
        await service.updateRoomAvailability(hotelId, roomId, moderatorId, {
          ...range,
          status: 'BLOCKED',
        });

        expect(
          (
            availabilityModel.updateMany.mock.calls[0] as [
              unknown,
              { $set: Record<string, unknown> },
            ]
          )[1].$set.blockedReason,
        ).toBeNull();
      });

      it('refuses to block over held or booked nights and changes nothing', async () => {
        availabilityModel.find.mockReturnValue(
          queryChain([{ localDate: '2099-01-11' }]),
        );

        await expect(
          service.updateRoomAvailability(hotelId, roomId, moderatorId, {
            ...range,
            status: 'BLOCKED',
          }),
        ).rejects.toMatchObject({
          response: {
            statusCode: 409,
            code: 'ROOM_HAS_FUTURE_BOOKINGS',
            message: expect.stringContaining('2099-01-11'),
          },
        });
        expect(availabilityModel.updateMany).not.toHaveBeenCalled();
        expect(session.commitTransaction).not.toHaveBeenCalled();
      });

      it('unblocks only blocked nights and clears the reason without a reservation check', async () => {
        const result = await service.updateRoomAvailability(
          hotelId,
          roomId,
          moderatorId,
          {
            ...range,
            status: 'AVAILABLE',
          },
        );

        const [filter, update] = availabilityModel.updateMany.mock.calls[0] as [
          { status: AvailabilityStatus },
          { $set: Record<string, unknown> },
        ];
        expect(filter.status).toBe(AvailabilityStatus.BLOCKED);
        expect(update.$set).toEqual({
          status: AvailabilityStatus.AVAILABLE,
          blockedReason: null,
        });
        expect(availabilityModel.find).not.toHaveBeenCalled();
        expect(result).toMatchObject({ status: 'AVAILABLE', updatedNights: 3 });
      });

      it('rejects a reason when unblocking and more than one action', async () => {
        await expect(
          service.updateRoomAvailability(hotelId, roomId, moderatorId, {
            ...range,
            status: 'AVAILABLE',
            blockedReason: 'x',
          }),
        ).rejects.toMatchObject({ response: { code: 'VALIDATION_FAILED' } });
        await expect(
          service.updateRoomAvailability(hotelId, roomId, moderatorId, {
            ...range,
            status: 'BLOCKED',
            remove: true,
          }),
        ).rejects.toMatchObject({ response: { code: 'VALIDATION_FAILED' } });
      });
    });

    describe('deactivating a room', () => {
      const stored = {
        _id: roomObjectId,
        hotelId: hotelObjectId,
        roomNumber: '101',
        roomType: 'DOUBLE',
        maxOccupancy: 2,
        basePriceMinor: 9000,
        currency: 'USD',
        status: RoomStatus.INACTIVE,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      it('deactivates a room without reservations from today onward', async () => {
        roomModel.findOneAndUpdate.mockReturnValue(execResolving(stored));

        const room = await service.updateRoom(hotelId, roomId, moderatorId, {
          status: RoomStatus.INACTIVE,
        });

        const [filter, update] = availabilityModel.find.mock.calls[0] as [
          {
            roomId: Types.ObjectId;
            localDate: { $gte: string };
            status: { $in: AvailabilityStatus[] };
          },
          unknown?,
        ];
        expect(filter.localDate.$gte).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(filter.status.$in).toEqual([
          AvailabilityStatus.HELD,
          AvailabilityStatus.BOOKED,
        ]);
        expect(update).toBeUndefined();
        expect(roomModel.findOneAndUpdate.mock.calls[0][1]).toEqual({
          $set: { status: RoomStatus.INACTIVE },
        });
        expect(roomModel.findOneAndUpdate.mock.calls[0][2]).toEqual({
          new: true,
          session,
        });
        // Writing the AVAILABLE nights from today makes a racing hold conflict with this one.
        const [lockFilter, lockUpdate, lockOptions] = availabilityModel
          .updateMany.mock.calls[0] as [
          {
            roomId: Types.ObjectId;
            localDate: { $gte: string };
            status: AvailabilityStatus;
          },
          unknown,
          unknown,
        ];
        expect(lockFilter.roomId).toEqual(roomObjectId);
        expect(lockFilter.localDate).toEqual(filter.localDate);
        expect(lockFilter.status).toBe(AvailabilityStatus.AVAILABLE);
        expect(lockUpdate).toEqual({ $currentDate: { updatedAt: true } });
        expect(lockOptions).toEqual({ session, timestamps: false });
        expect(room).toEqual(
          expect.objectContaining({
            id: roomId,
            status: RoomStatus.INACTIVE,
            repricedNights: 0,
          }),
        );
      });

      it('refuses when a night from today onward is held or booked', async () => {
        availabilityModel.find.mockReturnValue(
          queryChain([{ localDate: '2099-03-01' }]),
        );

        await expect(
          service.updateRoom(hotelId, roomId, moderatorId, {
            status: RoomStatus.INACTIVE,
          }),
        ).rejects.toMatchObject({
          response: { statusCode: 409, code: 'ROOM_HAS_FUTURE_BOOKINGS' },
        });
        expect(roomModel.findOneAndUpdate).not.toHaveBeenCalled();
        expect(availabilityModel.updateMany).not.toHaveBeenCalled();
      });

      it('must be sent without other changes', async () => {
        await expect(
          service.updateRoom(hotelId, roomId, moderatorId, {
            status: RoomStatus.INACTIVE,
            bedCount: 2,
          }),
        ).rejects.toMatchObject({ response: { code: 'VALIDATION_FAILED' } });
        expect(usersService.findAssignedProviderId).not.toHaveBeenCalled();
      });
    });

    describe('deleting a room', () => {
      it('finds a room of the moderator hotel that is not deleted yet', async () => {
        const found = await service.findRoomForDeletion(
          hotelId,
          roomId,
          moderatorId,
        );

        expect(found).toEqual({ roomId: roomObjectId });
        expect(
          (roomModel.findOne.mock.calls[0] as [Record<string, unknown>])[0],
        ).toEqual({
          _id: roomId,
          hotelId,
          deletedAt: null,
        });
      });

      it('answers 404 for a malformed or unknown room and 403 for another hotel', async () => {
        await expect(
          service.findRoomForDeletion(hotelId, 'bad', moderatorId),
        ).rejects.toMatchObject({
          response: { statusCode: 404 },
        });
        roomModel.findOne.mockReturnValue(queryChain(null));
        await expect(
          service.findRoomForDeletion(hotelId, roomId, moderatorId),
        ).rejects.toMatchObject({
          response: { statusCode: 404 },
        });
        usersService.findAssignedProviderId.mockResolvedValue(
          new Types.ObjectId().toString(),
        );
        await expect(
          service.findRoomForDeletion(hotelId, roomId, moderatorId),
        ).rejects.toMatchObject({
          response: { statusCode: 403 },
        });
      });

      it('soft-deletes the room and removes its remaining availability rows', async () => {
        roomModel.findOneAndUpdate.mockReturnValue(
          execResolving({ _id: roomObjectId }),
        );

        await service.softDeleteRoom(hotelId, { roomId: roomObjectId });

        const [filter, update] = roomModel.findOneAndUpdate.mock.calls[0] as [
          unknown,
          { $set: { status: RoomStatus; deletedAt: Date } },
        ];
        expect(filter).toEqual({ _id: roomObjectId, hotelId, deletedAt: null });
        expect(update.$set.status).toBe(RoomStatus.INACTIVE);
        expect(update.$set.deletedAt).toBeInstanceOf(Date);
        expect(availabilityModel.deleteMany).toHaveBeenCalledWith(
          { roomId: roomObjectId, status: { $in: EDITABLE } },
          { session },
        );
        expect(roomModel.findOneAndUpdate.mock.calls[0][2]).toEqual({
          session,
        });
        expect(session.commitTransaction).toHaveBeenCalled();
      });

      it('refuses a room that has held or booked nights or a booking link', async () => {
        availabilityModel.exists.mockReturnValue(
          execResolving({ _id: new Types.ObjectId() }),
        );

        await expect(
          service.softDeleteRoom(hotelId, { roomId: roomObjectId }),
        ).rejects.toMatchObject({
          response: { statusCode: 409, code: 'ROOM_HAS_BEEN_RESERVED' },
        });
        expect(roomModel.findOneAndUpdate).not.toHaveBeenCalled();
        expect(availabilityModel.deleteMany).not.toHaveBeenCalled();
      });

      it('answers 404 when the room was deleted in the meantime', async () => {
        roomModel.findOneAndUpdate.mockReturnValue(execResolving(null));

        await expect(
          service.softDeleteRoom(hotelId, { roomId: roomObjectId }),
        ).rejects.toMatchObject({
          response: { statusCode: 404 },
        });
        expect(availabilityModel.deleteMany).not.toHaveBeenCalled();
      });
    });
  });

  describe('listRoomNights (HTL-08)', () => {
    const hotelObjectId = new Types.ObjectId();
    const hotelId = hotelObjectId.toString();
    const moderatorId = new Types.ObjectId().toString();
    const roomA = new Types.ObjectId();
    const roomB = new Types.ObjectId();
    const bookingId = new Types.ObjectId();

    beforeEach(() => {
      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      model.findOne.mockReturnValue(
        queryChain({ _id: hotelObjectId, timeZone: 'Africa/Cairo' }),
      );
    });

    it('lists active rooms by room number with their own nights in the range', async () => {
      roomModel.find.mockReturnValue(
        queryChain([
          { _id: roomB, roomNumber: '102', roomType: 'SUITE' },
          { _id: roomA, roomNumber: '9', roomType: 'DOUBLE' },
        ]),
      );
      availabilityModel.find.mockReturnValue(
        queryChain([
          {
            roomId: roomA,
            localDate: '2099-01-01',
            status: AvailabilityStatus.BOOKED,
            bookingId,
          },
          {
            roomId: roomB,
            localDate: '2099-01-02',
            status: AvailabilityStatus.BLOCKED,
            blockedReason: 'x',
          },
        ]),
      );

      const rooms = await service.listRoomNights(
        hotelId,
        moderatorId,
        '2099-01-01',
        '2099-01-05',
        { page: 1, limit: 10 },
      );

      expect(roomModel.find).toHaveBeenCalledWith({
        hotelId: hotelObjectId,
        status: RoomStatus.ACTIVE,
        deletedAt: null,
      });
      expect(availabilityModel.find).toHaveBeenCalledWith({
        hotelId: hotelObjectId,
        // Only the page's rooms, in room-number order ("9" before "102").
        roomId: { $in: [roomA, roomB] },
        localDate: { $gte: '2099-01-01', $lte: '2099-01-05' },
      });
      expect(rooms).toEqual({
        total: 2,
        roomTypes: ['DOUBLE', 'SUITE'],
        rooms: [
          {
            roomId: roomA.toString(),
            roomNumber: '9',
            roomType: 'DOUBLE',
            nights: [
              {
                localDate: '2099-01-01',
                status: AvailabilityStatus.BOOKED,
                bookingId,
                blockedReason: null,
              },
            ],
          },
          {
            roomId: roomB.toString(),
            roomNumber: '102',
            roomType: 'SUITE',
            nights: [
              {
                localDate: '2099-01-02',
                status: AvailabilityStatus.BLOCKED,
                bookingId: null,
                blockedReason: 'x',
              },
            ],
          },
        ],
      });
    });

    // GEN-05: one page of rooms, in room-number order; only that page's nights are read.
    it("pages the rooms and reads only that page's nights", async () => {
      roomModel.find.mockReturnValue(
        queryChain([
          { _id: roomB, roomNumber: '102', roomType: 'SUITE' },
          { _id: roomA, roomNumber: '9', roomType: 'DOUBLE' },
        ]),
      );
      availabilityModel.find.mockReturnValue(queryChain([]));

      const page = await service.listRoomNights(
        hotelId,
        moderatorId,
        '2099-01-01',
        '2099-01-05',
        { page: 2, limit: 1 },
      );

      expect(page).toEqual({
        total: 2,
        roomTypes: ['DOUBLE', 'SUITE'],
        rooms: [
          {
            roomId: roomB.toString(),
            roomNumber: '102',
            roomType: 'SUITE',
            nights: [],
          },
        ],
      });
      expect(availabilityModel.find).toHaveBeenCalledWith(
        expect.objectContaining({ roomId: { $in: [roomB] } }),
      );
    });

    // M-15: the type filter narrows rooms and total; roomTypes still lists every type.
    it('filters rooms by exact room type before paging', async () => {
      roomModel.find.mockReturnValue(
        queryChain([
          { _id: roomB, roomNumber: '102', roomType: 'SUITE' },
          { _id: roomA, roomNumber: '9', roomType: 'DOUBLE' },
        ]),
      );
      availabilityModel.find.mockReturnValue(queryChain([]));

      const page = await service.listRoomNights(
        hotelId,
        moderatorId,
        '2099-01-01',
        '2099-01-05',
        { page: 1, limit: 10 },
        'SUITE',
      );

      expect(page).toEqual({
        total: 1,
        roomTypes: ['DOUBLE', 'SUITE'],
        rooms: [
          {
            roomId: roomB.toString(),
            roomNumber: '102',
            roomType: 'SUITE',
            nights: [],
          },
        ],
      });
      expect(availabilityModel.find).toHaveBeenCalledWith(
        expect.objectContaining({ roomId: { $in: [roomB] } }),
      );
    });

    it("rejects another hotel's moderator and an inactive hotel", async () => {
      usersService.findAssignedProviderId.mockResolvedValue(
        new Types.ObjectId().toString(),
      );
      await expect(
        service.listRoomNights(
          hotelId,
          moderatorId,
          '2099-01-01',
          '2099-01-02',
          { page: 1, limit: 10 },
        ),
      ).rejects.toMatchObject({ response: { statusCode: 403 } });
      expect(roomModel.find).not.toHaveBeenCalled();

      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      model.findOne.mockReturnValue(queryChain(null));
      await expect(
        service.listRoomNights(
          hotelId,
          moderatorId,
          '2099-01-01',
          '2099-01-02',
          { page: 1, limit: 10 },
        ),
      ).rejects.toMatchObject({ response: { statusCode: 404 } });
    });
  });

  describe('updateHotelPolicies (HTL-09, HTL-10)', () => {
    const hotelObjectId = new Types.ObjectId();
    const hotelId = hotelObjectId.toString();
    const moderatorId = new Types.ObjectId().toString();
    const dto = { checkInTime: '15:00', checkOutTime: '11:00' };
    const updatedAt = new Date();
    const execResolving = (value: unknown) => ({
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(value),
    });

    beforeEach(() => {
      usersService.findAssignedProviderId.mockResolvedValue(hotelId);
      model.findOne.mockReturnValue(
        queryChain({ _id: hotelObjectId, timeZone: 'Africa/Cairo' }),
      );
      model.findOneAndUpdate.mockReturnValue(
        execResolving({ _id: hotelObjectId, ...dto, updatedAt }),
      );
    });

    it('stores both times on the active hotel and returns them', async () => {
      const result = await service.updateHotelPolicies(
        hotelId,
        moderatorId,
        dto,
      );

      expect(model.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: hotelId, isActive: true },
        [{ $set: dto }],
        { new: true, updatePipeline: true },
      );
      expect(result).toEqual({
        hotelId,
        ...dto,
        cancellationTiers: null,
        cancellationPolicyVersion: null,
        updatedAt,
      });
    });

    it('rejects an update with nothing to change before any lookup', async () => {
      await expect(
        service.updateHotelPolicies(hotelId, moderatorId, {}),
      ).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED' },
      });
      expect(usersService.findAssignedProviderId).not.toHaveBeenCalled();
    });

    it('stores tiers largest first, in hours, with an atomic version bump', async () => {
      model.findOneAndUpdate.mockReturnValue(
        execResolving({
          _id: hotelObjectId,
          ...dto,
          cancellationPolicy: {
            version: 2,
            updatedAt,
            refundable: true,
            tiers: [
              { minHoursBefore: 168, refundPercent: 100, flatFeeMinor: 0 },
              { minHoursBefore: 24, refundPercent: 50, flatFeeMinor: 0 },
            ],
          },
          updatedAt,
        }),
      );

      const result = await service.updateHotelPolicies(hotelId, moderatorId, {
        cancellationTiers: [
          { daysBeforeCheckIn: 1, refundPercent: 50 },
          { daysBeforeCheckIn: 7, refundPercent: 100 },
        ],
      });

      const [, pipeline] = model.findOneAndUpdate.mock.calls[0] as [
        unknown,
        [{ $set: Record<string, unknown> }],
      ];
      expect(Object.keys(pipeline[0].$set)).toEqual(['cancellationPolicy']);
      // A new object replaces the stored policy (no stale description survives), and the
      // moderator's values are literals, never expressions.
      expect(pipeline[0].$set.cancellationPolicy).toEqual({
        $mergeObjects: [
          {
            $literal: {
              refundable: true,
              tiers: [
                { minHoursBefore: 168, refundPercent: 100, flatFeeMinor: 0 },
                { minHoursBefore: 24, refundPercent: 50, flatFeeMinor: 0 },
              ],
            },
          },
          {
            version: {
              $add: [{ $ifNull: ['$cancellationPolicy.version', 0] }, 1],
            },
            updatedAt: '$$NOW',
          },
        ],
      });
      expect(result.cancellationTiers).toEqual([
        { daysBeforeCheckIn: 7, refundPercent: 100 },
        { daysBeforeCheckIn: 1, refundPercent: 50 },
      ]);
      expect(result.cancellationPolicyVersion).toBe(2);
    });

    it('stores an empty tier list as a non-refundable policy', async () => {
      await service.updateHotelPolicies(hotelId, moderatorId, {
        cancellationTiers: [],
      });

      const [, pipeline] = model.findOneAndUpdate.mock.calls[0] as [
        unknown,
        [
          {
            $set: {
              cancellationPolicy: {
                $mergeObjects: [
                  { $literal: { refundable: boolean; tiers: unknown[] } },
                  unknown,
                ];
              };
            };
          },
        ],
      ];
      const [stored] = pipeline[0].$set.cancellationPolicy.$mergeObjects;
      expect(stored.$literal).toEqual({ refundable: false, tiers: [] });
    });

    it('leaves the policy out of the update when only the times are sent', async () => {
      await service.updateHotelPolicies(hotelId, moderatorId, dto);

      const [, pipeline] = model.findOneAndUpdate.mock.calls[0] as [
        unknown,
        [{ $set: Record<string, unknown> }],
      ];
      expect(pipeline[0].$set).toEqual(dto);
    });

    it('does not mutate the tiers it was given', async () => {
      const tiers = [
        { daysBeforeCheckIn: 1, refundPercent: 50 },
        { daysBeforeCheckIn: 7, refundPercent: 100 },
      ];

      await service.updateHotelPolicies(hotelId, moderatorId, {
        cancellationTiers: tiers,
      });

      expect(tiers.map((tier) => tier.daysBeforeCheckIn)).toEqual([1, 7]);
    });

    it("rejects another hotel's moderator before writing", async () => {
      usersService.findAssignedProviderId.mockResolvedValue(
        new Types.ObjectId().toString(),
      );

      await expect(
        service.updateHotelPolicies(hotelId, moderatorId, dto),
      ).rejects.toMatchObject({
        response: { statusCode: 403, code: 'FORBIDDEN' },
      });
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('answers 404 for an inactive hotel, including one deactivated during the update', async () => {
      model.findOne.mockReturnValue(queryChain(null));
      await expect(
        service.updateHotelPolicies(hotelId, moderatorId, dto),
      ).rejects.toMatchObject({
        response: { statusCode: 404 },
      });

      model.findOne.mockReturnValue(
        queryChain({ _id: hotelObjectId, timeZone: 'Africa/Cairo' }),
      );
      model.findOneAndUpdate.mockReturnValue(execResolving(null));
      await expect(
        service.updateHotelPolicies(hotelId, moderatorId, dto),
      ).rejects.toMatchObject({
        response: { statusCode: 404 },
      });
    });
  });
});
