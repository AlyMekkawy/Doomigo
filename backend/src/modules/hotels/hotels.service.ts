import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, isValidObjectId } from 'mongoose';

import { CancellationPolicy } from '../../common/schemas/cancellation-policy.schema';
import { Image, ImageMimeType } from '../../common/schemas/image.schema';
import { sniffImageMimeType } from '../../common/storage/image-mime';
import { StorageService } from '../../common/storage/storage.service';
import type { StoredFile } from '../../common/storage/storage.service';
import {
  MAX_AVAILABILITY_RANGE_DAYS,
  MAX_IMAGES_PER_ENTITY,
  getBookingCurrency,
} from '../../config/business.constants';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { ProviderType } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { CreateHotelDto } from './dto/create-hotel.dto';
import { CreateRoomAvailabilityDto } from './dto/create-room-availability.dto';
import { CreateRoomDto } from './dto/create-room.dto';
import { UpdateHotelPoliciesDto } from './dto/update-hotel-policies.dto';
import { UpdateHotelDto } from './dto/update-hotel.dto';
import { UpdateRoomAvailabilityDto } from './dto/update-room-availability.dto';
import { UpdateRoomDto } from './dto/update-room.dto';
import { AvailabilityStatus, RoomStatus } from './hotels.enums';
import { Hotel, HotelDocument } from './schemas/hotel.schema';
import { RoomAvailability } from './schemas/room-availability.schema';
import { Room, RoomDocument } from './schemas/room.schema';

export interface HotelPhotoFile {
  buffer: Buffer;
}

export interface HotelImageResponse {
  id: string;
  url: string;
  mimeType: ImageMimeType;
  sizeBytes: number;
  uploadedAt: Date;
}

export interface HotelResponse {
  id: string;
  name: string;
  address: string;
  cityId: string;
  countryCode: string | null;
  description?: string;
  starRating?: number;
  amenities: string[];
  images: HotelImageResponse[];
  timeZone: string;
  checkInTime: string;
  checkOutTime: string;
  avgRating: number;
  reviewCount: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface HotelPoliciesResponse {
  hotelId: string;
  checkInTime: string;
  checkOutTime: string;
  cancellationTiers: { daysBeforeCheckIn: number; refundPercent: number }[] | null;
  cancellationPolicyVersion: number | null;
  updatedAt: Date;
}

export interface HotelStay {
  checkInDate: string;
  checkOutDate: string;
}

export interface CreatedRoomResponse {
  id: string;
  hotelId: string;
  roomNumber: string;
  roomType: string;
  bedCount?: number;
  maxOccupancy: number;
  basePriceMinor: number;
  currency: string;
  status: RoomStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface UpdatedRoomResponse extends CreatedRoomResponse {
  repricedNights: number;
  removedNights: number;
}

export interface RoomAvailabilityUpdateResponse {
  hotelId: string;
  roomId: string;
  startDate: string;
  endDate: string;
  status: UpdateRoomAvailabilityDto['status'];
  updatedNights: number;
}

export interface RoomForDeletion {
  roomId: Types.ObjectId;
  timeZone: string;
}

export interface RoomAvailabilityRangeResponse {
  hotelId: string;
  roomId: string;
  startDate: string;
  endDate: string;
  nightCount: number;
  priceMinor: number;
  currency: string;
}

export interface ManagedRoomNight {
  localDate: string;
  status: AvailabilityStatus;
  bookingId: Types.ObjectId | null;
  blockedReason: string | null;
}

export interface ManagedRoomAvailability {
  roomId: string;
  roomNumber: string;
  roomType: string;
  nights: ManagedRoomNight[];
}

export interface AvailableRoomResponse {
  id: string;
  roomNumber: string;
  roomType: string;
  maxOccupancy: number;
  bedCount?: number;
  bedConfiguration?: string;
  amenities: string[];
  images: HotelImageResponse[];
  currency: string;
  nightCount: number;
  totalMinor: number;
  nights: { localDate: string; priceMinor: number }[];
}

export interface HotelDetails extends HotelResponse {
  houseRules?: string;
  cancellationPolicy: CancellationPolicy | null;
  availableRooms: AvailableRoomResponse[] | null;
}

interface StoredNight {
  roomId: Types.ObjectId;
  localDate: string;
  priceMinor: number;
}

type StoredRoom = Room & { _id: Types.ObjectId };

const HOURS_PER_DAY = 24;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MONGO_DUPLICATE_KEY = 11000;

const validationFailed = (field: string, message: string) =>
  new BadRequestException({
    statusCode: 400,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    details: { [field]: [message] },
  });

const hotelNotFound = () =>
  new NotFoundException({
    statusCode: 404,
    code: 'NOT_FOUND',
    message: 'Hotel not found',
  });

const hotelPhotosChanged = () =>
  new ConflictException({
    statusCode: 409,
    code: 'HOTEL_PHOTOS_CHANGED',
    message: "The hotel's photos changed during this request; please try again",
  });

const roomNotFound = () =>
  new NotFoundException({
    statusCode: 404,
    code: 'NOT_FOUND',
    message: 'Room not found',
  });

const EDITABLE_NIGHT_STATUSES = [
  AvailabilityStatus.AVAILABLE,
  AvailabilityStatus.BLOCKED,
];
const RESERVED_NIGHT_STATUSES = [
  AvailabilityStatus.HELD,
  AvailabilityStatus.BOOKED,
];

export const roomHasBeenReserved = () =>
  new ConflictException({
    statusCode: 409,
    code: 'ROOM_HAS_BEEN_RESERVED',
    message: 'A room that has been reserved cannot be deleted',
  });

const toRoomResponse = (room: RoomDocument): CreatedRoomResponse => {
  const { createdAt, updatedAt } = room as RoomDocument & {
    createdAt: Date;
    updatedAt: Date;
  };

  return {
    id: room._id.toString(),
    hotelId: room.hotelId.toString(),
    roomNumber: room.roomNumber,
    roomType: room.roomType,
    bedCount: room.bedCount,
    maxOccupancy: room.maxOccupancy,
    basePriceMinor: room.basePriceMinor,
    currency: room.currency,
    status: room.status,
    createdAt,
    updatedAt,
  };
};

const availabilityOverlap = () => {
  const message = 'The date range overlaps availability already defined for this room';
  return new ConflictException({
    statusCode: 409,
    code: 'AVAILABILITY_OVERLAP',
    message,
    details: { startDate: [message] },
  });
};

const addDays = (date: string, days: number): string => {
  const shifted = new Date(`${date}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
};

const todayInZone = (timeZone: string): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

const countNights = ({ checkInDate, checkOutDate }: HotelStay): number =>
  (Date.parse(checkOutDate) - Date.parse(checkInDate)) / MS_PER_DAY;

const toImageResponse = (image: Image): HotelImageResponse => ({
  id: image._id.toString(),
  url: image.url,
  mimeType: image.mimeType,
  sizeBytes: image.sizeBytes,
  uploadedAt: image.uploadedAt,
});

const toCancellationPolicyResponse = (
  policy: CancellationPolicy,
): CancellationPolicy => ({
  version: policy.version,
  updatedAt: policy.updatedAt,
  refundable: policy.refundable,
  tiers: policy.tiers.map((tier) => ({
    minHoursBefore: tier.minHoursBefore,
    refundPercent: tier.refundPercent,
    flatFeeMinor: tier.flatFeeMinor,
  })),
  description: policy.description,
});

@Injectable()
export class HotelsService {
  constructor(
    @InjectModel(Hotel.name) private readonly hotelModel: Model<Hotel>,
    @InjectModel(Room.name) private readonly roomModel: Model<Room>,
    @InjectModel(RoomAvailability.name)
    private readonly availabilityModel: Model<RoomAvailability>,
    private readonly referenceDataService: ReferenceDataService,
    private readonly storageService: StorageService,
    private readonly usersService: UsersService,
  ) {}

  // HTL-09, HTL-10: existing bookings keep the policy they were snapshotted with.
  async updateHotelPolicies(
    hotelId: string,
    moderatorUserId: string,
    dto: UpdateHotelPoliciesDto,
  ): Promise<HotelPoliciesResponse> {
    const { checkInTime, checkOutTime, cancellationTiers } = dto;
    if (
      checkInTime === undefined &&
      checkOutTime === undefined &&
      cancellationTiers === undefined
    ) {
      throw validationFailed('body', 'At least one field to change is required');
    }
    await this.findManagedHotel(hotelId, moderatorUserId);

    const set: Record<string, unknown> = {};
    if (checkInTime !== undefined) set.checkInTime = checkInTime;
    if (checkOutTime !== undefined) set.checkOutTime = checkOutTime;
    if (cancellationTiers !== undefined) {
      // The stored policy follows the shared refund rule (hours); the API speaks days.
      set.cancellationPolicy = {
        version: {
          $add: [{ $ifNull: ['$cancellationPolicy.version', 0] }, 1],
        },
        updatedAt: '$$NOW',
        refundable: cancellationTiers.length > 0,
        tiers: [...cancellationTiers]
          .sort((a, b) => b.daysBeforeCheckIn - a.daysBeforeCheckIn)
          .map((tier) => ({
            minHoursBefore: tier.daysBeforeCheckIn * HOURS_PER_DAY,
            refundPercent: tier.refundPercent,
            flatFeeMinor: 0,
          })),
      };
    }

    const hotel = await this.hotelModel
      .findOneAndUpdate({ _id: hotelId, isActive: true }, [{ $set: set }], {
        new: true,
        updatePipeline: true,
      })
      .lean<{
        _id: Types.ObjectId;
        checkInTime: string;
        checkOutTime: string;
        cancellationPolicy?: CancellationPolicy | null;
        updatedAt: Date;
      }>()
      .exec();
    if (!hotel) throw hotelNotFound();

    const policy = hotel.cancellationPolicy ?? null;
    return {
      hotelId: hotel._id.toString(),
      checkInTime: hotel.checkInTime,
      checkOutTime: hotel.checkOutTime,
      cancellationTiers: policy
        ? policy.tiers.map((tier) => ({
            daysBeforeCheckIn: tier.minHoursBefore / HOURS_PER_DAY,
            refundPercent: tier.refundPercent,
          }))
        : null,
      cancellationPolicyVersion: policy?.version ?? null,
      updatedAt: hotel.updatedAt,
    };
  }

  async createRoom(
    hotelId: string,
    moderatorUserId: string,
    dto: CreateRoomDto,
  ): Promise<CreatedRoomResponse> {
    await this.findManagedHotel(hotelId, moderatorUserId);

    try {
      const room = await this.roomModel.create({
        hotelId,
        roomNumber: dto.roomNumber,
        roomType: dto.roomType,
        bedCount: dto.bedCount,
        maxOccupancy: dto.maxOccupancy,
        basePriceMinor: dto.basePriceMinor,
        currency: getBookingCurrency(),
      });

      return toRoomResponse(room);
    } catch (error) {
      if ((error as { code?: number })?.code === MONGO_DUPLICATE_KEY) {
        const message = 'Room number is already used in this hotel';
        throw new ConflictException({
          statusCode: 409,
          code: 'ROOM_NUMBER_TAKEN',
          message,
          details: { roomNumber: [message] },
        });
      }
      throw error;
    }
  }

  async createRoomAvailability(
    hotelId: string,
    roomId: string,
    moderatorUserId: string,
    dto: CreateRoomAvailabilityDto,
  ): Promise<RoomAvailabilityRangeResponse> {
    const hotel = await this.findManagedHotel(hotelId, moderatorUserId);
    const room = await this.findManagedRoom(hotelId, roomId);

    const { startDate, endDate } = dto;
    if (startDate < todayInZone(hotel.timeZone)) {
      throw validationFailed('startDate', 'Start date cannot be in the past');
    }

    const nightCount =
      countNights({ checkInDate: startDate, checkOutDate: endDate }) + 1;
    if (nightCount > MAX_AVAILABILITY_RANGE_DAYS) {
      throw validationFailed(
        'endDate',
        `A date range can cover at most ${MAX_AVAILABILITY_RANGE_DAYS} nights`,
      );
    }

    const overlapping = await this.availabilityModel
      .exists({
        roomId: room._id,
        localDate: { $gte: startDate, $lte: endDate },
      })
      .exec();
    if (overlapping) throw availabilityOverlap();

    const nights = Array.from({ length: nightCount }, (_unused, index) => ({
      _id: new Types.ObjectId(),
      roomId: room._id,
      hotelId: hotel._id,
      localDate: addDays(startDate, index),
      priceMinor: room.basePriceMinor,
      currency: room.currency,
    }));

    try {
      await this.availabilityModel.insertMany(nights);
    } catch (error) {
      await this.availabilityModel
        .deleteMany({
          _id: { $in: nights.map((night) => night._id) },
          status: AvailabilityStatus.AVAILABLE,
        })
        .exec();
      if ((error as { code?: number })?.code === MONGO_DUPLICATE_KEY) {
        throw availabilityOverlap();
      }
      throw error;
    }

    return {
      hotelId: hotel._id.toString(),
      roomId: room._id.toString(),
      startDate,
      endDate,
      nightCount,
      priceMinor: room.basePriceMinor,
      currency: room.currency,
    };
  }

  async updateRoom(
    hotelId: string,
    roomId: string,
    moderatorUserId: string,
    dto: UpdateRoomDto,
  ): Promise<UpdatedRoomResponse> {
    const { bedCount, maxOccupancy, basePriceMinor, removeAvailability, status } =
      dto;
    if (
      bedCount === undefined &&
      maxOccupancy === undefined &&
      basePriceMinor === undefined &&
      removeAvailability === undefined &&
      status === undefined
    ) {
      throw validationFailed('body', 'At least one field to change is required');
    }

    const hotel = await this.findManagedHotel(hotelId, moderatorUserId);
    const { _id: storedRoomId } = await this.findManagedRoom(hotelId, roomId);
    const today = todayInZone(hotel.timeZone);

    const removalDates = removeAvailability && {
      $gte: removeAvailability.startDate,
      $lte: removeAvailability.endDate,
    };
    if (removeAvailability && removeAvailability.startDate < today) {
      throw validationFailed(
        'removeAvailability.startDate',
        'Start date cannot be in the past',
      );
    }
    if (removalDates) {
      await this.assertNoReservations(storedRoomId, removalDates);
    }
    if (status) {
      await this.assertNoReservations(storedRoomId, { $gte: today });
    }

    const room = await this.roomModel
      .findOneAndUpdate(
        {
          _id: storedRoomId,
          hotelId,
          status: RoomStatus.ACTIVE,
          deletedAt: null,
        },
        {
          $set: {
            ...(bedCount !== undefined && { bedCount }),
            ...(maxOccupancy !== undefined && { maxOccupancy }),
            ...(basePriceMinor !== undefined && { basePriceMinor }),
            ...(status !== undefined && { status }),
          },
        },
        { returnDocument: 'after', runValidators: true },
      )
      .exec();
    if (!room) throw roomNotFound();

    const removed = removalDates
      ? await this.availabilityModel
          .deleteMany({
            roomId: storedRoomId,
            localDate: removalDates,
            status: { $in: EDITABLE_NIGHT_STATUSES },
          })
          .exec()
      : null;

    const repriced =
      basePriceMinor !== undefined
        ? await this.availabilityModel
            .updateMany(
              {
                roomId: storedRoomId,
                localDate: { $gte: today },
                status: { $in: EDITABLE_NIGHT_STATUSES },
              },
              { $set: { priceMinor: basePriceMinor } },
            )
            .exec()
        : null;

    return {
      ...toRoomResponse(room),
      repricedNights: repriced?.modifiedCount ?? 0,
      removedNights: removed?.deletedCount ?? 0,
    };
  }

  async updateRoomAvailability(
    hotelId: string,
    roomId: string,
    moderatorUserId: string,
    dto: UpdateRoomAvailabilityDto,
  ): Promise<RoomAvailabilityUpdateResponse> {
    const { startDate, endDate, status, blockedReason } = dto;
    if (status === AvailabilityStatus.AVAILABLE && blockedReason !== undefined) {
      throw validationFailed(
        'blockedReason',
        'A reason is only allowed when blocking',
      );
    }

    const hotel = await this.findManagedHotel(hotelId, moderatorUserId);
    const room = await this.findManagedRoom(hotelId, roomId);

    if (startDate < todayInZone(hotel.timeZone)) {
      throw validationFailed('startDate', 'Start date cannot be in the past');
    }

    const nights = {
      roomId: room._id,
      localDate: { $gte: startDate, $lte: endDate },
    };
    const blocking = status === AvailabilityStatus.BLOCKED;
    if (blocking) await this.assertNoReservations(room._id, nights.localDate);

    const result = await this.availabilityModel
      .updateMany(
        {
          ...nights,
          status: blocking
            ? AvailabilityStatus.AVAILABLE
            : AvailabilityStatus.BLOCKED,
        },
        { $set: { status, blockedReason: blockedReason ?? null } },
      )
      .exec();

    return {
      hotelId: hotel._id.toString(),
      roomId: room._id.toString(),
      startDate,
      endDate,
      status,
      updatedNights: result.modifiedCount,
    };
  }

  // HTL-08: every active room of the moderator's hotel with its stored nights in the range.
  async listRoomNights(
    hotelId: string,
    moderatorUserId: string,
    startDate: string,
    endDate: string,
  ): Promise<ManagedRoomAvailability[]> {
    const hotel = await this.findManagedHotel(hotelId, moderatorUserId);

    const rooms = await this.roomModel
      .find({ hotelId: hotel._id, status: RoomStatus.ACTIVE, deletedAt: null })
      .select({ roomNumber: 1, roomType: 1 })
      .lean<{ _id: Types.ObjectId; roomNumber: string; roomType: string }[]>()
      .exec();
    const nights = await this.availabilityModel
      .find({
        hotelId: hotel._id,
        roomId: { $in: rooms.map((room) => room._id) },
        localDate: { $gte: startDate, $lte: endDate },
      })
      .sort({ localDate: 1 })
      .select({ roomId: 1, localDate: 1, status: 1, bookingId: 1, blockedReason: 1 })
      .lean<(ManagedRoomNight & { roomId: Types.ObjectId })[]>()
      .exec();

    return rooms
      .sort((a, b) =>
        a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true }),
      )
      .map((room) => ({
        roomId: room._id.toString(),
        roomNumber: room.roomNumber,
        roomType: room.roomType,
        nights: nights
          .filter((night) => night.roomId.equals(room._id))
          .map(({ localDate, status, bookingId, blockedReason }) => ({
            localDate,
            status,
            bookingId: bookingId ?? null,
            blockedReason: blockedReason ?? null,
          })),
      }));
  }

  async findRoomForDeletion(
    hotelId: string,
    roomId: string,
    moderatorUserId: string,
  ): Promise<RoomForDeletion> {
    const hotel = await this.findManagedHotel(hotelId, moderatorUserId);

    if (!isValidObjectId(roomId)) throw roomNotFound();
    const room = await this.roomModel
      .findOne({ _id: roomId, hotelId, deletedAt: null })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }>()
      .exec();
    if (!room) throw roomNotFound();

    return { roomId: room._id, timeZone: hotel.timeZone };
  }

  async softDeleteRoom(
    hotelId: string,
    { roomId, timeZone }: RoomForDeletion,
  ): Promise<void> {
    const reserved = await this.availabilityModel
      .exists({
        roomId,
        $or: [
          { status: { $in: RESERVED_NIGHT_STATUSES } },
          { bookingId: { $ne: null } },
        ],
      })
      .exec();
    if (reserved) throw roomHasBeenReserved();

    const room = await this.roomModel
      .findOneAndUpdate(
        { _id: roomId, hotelId, deletedAt: null },
        { $set: { status: RoomStatus.INACTIVE, deletedAt: new Date() } },
      )
      .exec();
    if (!room) throw roomNotFound();

    await this.availabilityModel
      .deleteMany({
        roomId,
        localDate: { $gte: todayInZone(timeZone) },
        status: { $in: EDITABLE_NIGHT_STATUSES },
      })
      .exec();
  }

  private async assertNoReservations(
    roomId: Types.ObjectId,
    localDate: { $gte: string; $lte?: string },
  ): Promise<void> {
    const reserved = await this.availabilityModel
      .find({
        roomId,
        localDate,
        status: { $in: RESERVED_NIGHT_STATUSES },
      })
      .sort({ localDate: 1 })
      .select({ localDate: 1 })
      .lean<{ localDate: string }[]>()
      .exec();
    if (reserved.length === 0) return;

    const dates = reserved.map((night) => night.localDate).join(', ');
    throw new ConflictException({
      statusCode: 409,
      code: 'ROOM_HAS_FUTURE_BOOKINGS',
      message: `This change overlaps reservations on: ${dates}`,
    });
  }

  private async findManagedRoom(hotelId: string, roomId: string) {
    if (!isValidObjectId(roomId)) throw roomNotFound();

    const room = await this.roomModel
      .findOne({
        _id: roomId,
        hotelId,
        status: RoomStatus.ACTIVE,
        deletedAt: null,
      })
      .select({ basePriceMinor: 1, currency: 1 })
      .lean<{ _id: Types.ObjectId; basePriceMinor: number; currency: string }>()
      .exec();
    if (!room) throw roomNotFound();
    return room;
  }

  private async findManagedHotel(
    hotelId: string,
    moderatorUserId: string,
  ): Promise<{ _id: Types.ObjectId; timeZone: string; images?: Image[] }> {
    const assignedHotelId = await this.usersService.findAssignedProviderId(
      moderatorUserId,
      ProviderType.HOTEL,
    );
    if (assignedHotelId !== hotelId) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'You can only manage the hotel assigned to you',
      });
    }

    const hotel = await this.hotelModel
      .findOne({ _id: hotelId, isActive: true })
      .select({ timeZone: 1, images: 1 })
      .lean<{ _id: Types.ObjectId; timeZone: string; images?: Image[] }>()
      .exec();
    if (!hotel) throw hotelNotFound();
    return hotel;
  }

  async create(
    dto: CreateHotelDto,
    photos: HotelPhotoFile[],
  ): Promise<HotelResponse> {
    const city = await this.referenceDataService.findCityById(dto.cityId);
    if (!city) {
      throw validationFailed('cityId', 'City does not exist');
    }

    const timeZone = dto.timeZone ?? city.timeZone;
    if (!timeZone) {
      throw validationFailed(
        'timeZone',
        'Time zone is required because the city has none',
      );
    }

    const sniffedPhotos = this.sniffPhotos(photos);

    const stored: StoredFile[] = [];
    try {
      const images = await this.storePhotos(sniffedPhotos, stored);

      const hotel = await this.hotelModel.create({
        name: dto.name,
        cityId: city.id,
        address: dto.address,
        description: dto.description,
        starRating: dto.starRating,
        amenities: dto.amenities ?? [],
        images,
        timeZone,
        checkInTime: dto.checkInTime,
        checkOutTime: dto.checkOutTime,
      });

      return this.toResponse(hotel, city.countryCode);
    } catch (error) {
      await this.deleteStoredFiles(stored.map((file) => file.storageKey));
      throw error;
    }
  }

  async updateHotel(
    hotelId: string,
    moderatorUserId: string,
    dto: UpdateHotelDto,
    photos: HotelPhotoFile[],
  ): Promise<HotelResponse> {
    const {
      name,
      address,
      cityId,
      timeZone,
      description,
      starRating,
      amenities,
      removePhotoIds = [],
    } = dto;
    if (
      photos.length === 0 &&
      Object.values(dto).every((value) => value === undefined)
    ) {
      throw validationFailed('body', 'At least one field to change is required');
    }

    const hotel = await this.findManagedHotel(hotelId, moderatorUserId);

    if (timeZone !== undefined && cityId === undefined) {
      throw validationFailed(
        'timeZone',
        'A time zone can only be changed together with the city',
      );
    }

    const newCity = cityId
      ? await this.referenceDataService.findCityById(cityId)
      : null;
    if (cityId && !newCity) {
      throw validationFailed('cityId', 'City does not exist');
    }
    const newTimeZone = timeZone ?? newCity?.timeZone;
    if (newCity && !newTimeZone) {
      throw validationFailed(
        'timeZone',
        'Time zone is required because the city has none',
      );
    }

    const removedIds = new Set(removePhotoIds);
    const currentImages = hotel.images ?? [];
    const currentIds = new Set(currentImages.map((image) => image._id.toString()));
    if ([...removedIds].some((id) => !currentIds.has(id))) {
      throw validationFailed(
        'removePhotoIds',
        'Each photo to remove must belong to this hotel',
      );
    }
    const keptImages = currentImages.filter(
      (image) => !removedIds.has(image._id.toString()),
    );

    const sniffedPhotos = this.sniffPhotos(photos);
    if (keptImages.length + sniffedPhotos.length > MAX_IMAGES_PER_ENTITY) {
      throw validationFailed(
        'photos',
        `A hotel can have at most ${MAX_IMAGES_PER_ENTITY} photos`,
      );
    }

    const photosChange = sniffedPhotos.length > 0 || removedIds.size > 0;
    const stored: StoredFile[] = [];
    let updated: HotelDocument | null;
    try {
      const newImages = await this.storePhotos(sniffedPhotos, stored);
      updated = await this.hotelModel
        .findOneAndUpdate(
          {
            _id: hotel._id,
            isActive: true,
            ...(photosChange && {
              images: { $size: currentImages.length },
              ...(currentImages.length > 0 && {
                'images._id': { $all: currentImages.map((image) => image._id) },
              }),
            }),
          },
          {
            $set: {
              ...(name !== undefined && { name }),
              ...(address !== undefined && { address }),
              ...(description !== undefined && { description }),
              ...(starRating !== undefined && { starRating }),
              ...(amenities !== undefined && { amenities }),
              ...(newCity && { cityId: newCity.id, timeZone: newTimeZone }),
              ...(photosChange && { images: [...keptImages, ...newImages] }),
            },
          },
          { returnDocument: 'after', runValidators: true },
        )
        .exec();
      if (!updated) {
        throw photosChange ? hotelPhotosChanged() : hotelNotFound();
      }
    } catch (error) {
      await this.deleteStoredFiles(stored.map((file) => file.storageKey));
      throw error;
    }

    await this.deleteStoredFiles(
      currentImages
        .filter((image) => removedIds.has(image._id.toString()))
        .map((image) => image.storageKey),
    );

    const city =
      newCity ?? (await this.referenceDataService.findCityById(updated.cityId));
    return this.toResponse(updated, city?.countryCode ?? null);
  }

  private async storePhotos(
    photos: { buffer: Buffer; mimeType: ImageMimeType }[],
    stored: StoredFile[],
  ): Promise<Image[]> {
    const images: Image[] = [];
    for (const photo of photos) {
      const file = await this.storageService.save(photo.buffer, photo.mimeType);
      stored.push(file);
      images.push({
        _id: new Types.ObjectId(),
        url: file.url,
        storageKey: file.storageKey,
        mimeType: photo.mimeType,
        sizeBytes: photo.buffer.length,
        uploadedAt: new Date(),
      });
    }
    return images;
  }

  private async deleteStoredFiles(storageKeys: string[]): Promise<void> {
    await Promise.allSettled(
      storageKeys.map((storageKey) => this.storageService.delete(storageKey)),
    );
  }

  async getDetails(id: string, stay?: HotelStay): Promise<HotelDetails> {
    if (!isValidObjectId(id)) throw hotelNotFound();

    const hotel = await this.hotelModel.findOne({ _id: id, isActive: true }).exec();
    if (!hotel) throw hotelNotFound();

    if (stay && stay.checkInDate < todayInZone(hotel.timeZone)) {
      throw validationFailed('checkInDate', 'Check-in date cannot be in the past');
    }

    const [city, availableRooms] = await Promise.all([
      this.referenceDataService.findCityById(hotel.cityId),
      stay ? this.findAvailableRooms(hotel._id, stay) : null,
    ]);

    return {
      ...this.toResponse(hotel, city?.countryCode ?? null),
      houseRules: hotel.houseRules,
      cancellationPolicy: hotel.cancellationPolicy
        ? toCancellationPolicyResponse(hotel.cancellationPolicy)
        : null,
      availableRooms,
    };
  }

  private async findAvailableRooms(
    hotelId: Types.ObjectId,
    stay: HotelStay,
  ): Promise<AvailableRoomResponse[]> {
    const nights = await this.availabilityModel
      .find({
        hotelId,
        localDate: { $gte: stay.checkInDate, $lt: stay.checkOutDate },
        status: AvailabilityStatus.AVAILABLE,
      })
      .sort({ localDate: 1 })
      .select({ roomId: 1, localDate: 1, priceMinor: 1 })
      .lean<StoredNight[]>()
      .exec();

    const nightsByRoom = new Map<string, StoredNight[]>();
    for (const night of nights) {
      const key = night.roomId.toString();
      nightsByRoom.set(key, [...(nightsByRoom.get(key) ?? []), night]);
    }

    const nightCount = countNights(stay);
    const fullyAvailableRoomIds = [...nightsByRoom.entries()]
      .filter(([, roomNights]) => roomNights.length === nightCount)
      .map(([roomId]) => roomId);
    if (fullyAvailableRoomIds.length === 0) return [];

    const rooms = await this.roomModel
      .find({
        _id: { $in: fullyAvailableRoomIds },
        hotelId,
        status: RoomStatus.ACTIVE,
        deletedAt: null,
      })
      .sort({ roomNumber: 1 })
      .lean<StoredRoom[]>()
      .exec();

    return rooms.map((room) => {
      const roomNights = nightsByRoom.get(room._id.toString()) ?? [];
      return {
        id: room._id.toString(),
        roomNumber: room.roomNumber,
        roomType: room.roomType,
        maxOccupancy: room.maxOccupancy,
        bedCount: room.bedCount,
        bedConfiguration: room.bedConfiguration,
        amenities: room.amenities,
        images: room.images.map(toImageResponse),
        currency: room.currency,
        nightCount,
        totalMinor: roomNights.reduce((sum, night) => sum + night.priceMinor, 0),
        nights: roomNights.map(({ localDate, priceMinor }) => ({
          localDate,
          priceMinor,
        })),
      };
    });
  }

  private sniffPhotos(photos: HotelPhotoFile[]) {
    if (photos.length > MAX_IMAGES_PER_ENTITY) {
      throw validationFailed(
        'photos',
        `At most ${MAX_IMAGES_PER_ENTITY} photos are allowed`,
      );
    }

    return photos.map((photo) => {
      const mimeType = sniffImageMimeType(photo.buffer);
      if (!mimeType) {
        throw validationFailed('photos', 'Photos must be JPEG, PNG or WEBP images');
      }
      return { buffer: photo.buffer, mimeType };
    });
  }

  private toResponse(
    hotel: HotelDocument,
    countryCode: string | null,
  ): HotelResponse {
    const { createdAt, updatedAt } = hotel as HotelDocument & {
      createdAt: Date;
      updatedAt: Date;
    };

    return {
      id: hotel._id.toString(),
      name: hotel.name,
      address: hotel.address,
      cityId: hotel.cityId,
      countryCode,
      description: hotel.description,
      starRating: hotel.starRating,
      amenities: hotel.amenities,
      images: hotel.images.map(toImageResponse),
      timeZone: hotel.timeZone,
      checkInTime: hotel.checkInTime,
      checkOutTime: hotel.checkOutTime,
      avgRating: hotel.avgRating,
      reviewCount: hotel.reviewCount,
      isActive: hotel.isActive,
      createdAt,
      updatedAt,
    };
  }

  // ACC-17: hotel display names by id (active or not), for admin listings.
  async findNamesByIds(ids: string[]): Promise<Map<string, string>> {
    const validIds = [...new Set(ids)].filter((id) => isValidObjectId(id));
    if (validIds.length === 0) return new Map();

    const hotels = await this.hotelModel
      .find({ _id: { $in: validIds } })
      .select({ name: 1 })
      .lean<{ _id: Types.ObjectId; name: string }[]>()
      .exec();
    return new Map(hotels.map((hotel) => [hotel._id.toString(), hotel.name]));
  }
}
