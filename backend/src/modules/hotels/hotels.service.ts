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
  MAX_IMAGES_PER_ENTITY,
  getBookingCurrency,
} from '../../config/business.constants';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { ProviderType } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { CreateHotelDto } from './dto/create-hotel.dto';
import { CreateRoomDto } from './dto/create-room.dto';
import { AvailabilityStatus, RoomStatus } from './hotels.enums';
import { Hotel, HotelDocument } from './schemas/hotel.schema';
import { RoomAvailability } from './schemas/room-availability.schema';
import { Room } from './schemas/room.schema';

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

  async createRoom(
    hotelId: string,
    moderatorUserId: string,
    dto: CreateRoomDto,
  ): Promise<CreatedRoomResponse> {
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
      .exists({ _id: hotelId, isActive: true })
      .exec();
    if (!hotel) throw hotelNotFound();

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
      const { createdAt, updatedAt } = room as typeof room & {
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
      const images = [];
      for (const photo of sniffedPhotos) {
        const file = await this.storageService.save(photo.buffer, photo.mimeType);
        stored.push(file);
        images.push({
          url: file.url,
          storageKey: file.storageKey,
          mimeType: photo.mimeType,
          sizeBytes: photo.buffer.length,
          uploadedAt: new Date(),
        });
      }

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
      await Promise.allSettled(
        stored.map((file) => this.storageService.delete(file.storageKey)),
      );
      throw error;
    }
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
