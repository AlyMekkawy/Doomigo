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
import { detectImageType } from '../../common/media/detect-image-type';
import {
  imageLimitReached,
  imageTooLarge,
  unsupportedImageType,
} from '../../common/media/media.errors';
import { StorageService } from '../../common/media/storage.service';
import {
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_ENTITY,
} from '../../config/business.constants';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { ProviderType } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { CreateHotelDto } from './dto/create-hotel.dto';
import { UpdateHotelDto } from './dto/update-hotel.dto';
import { AvailabilityStatus, RoomStatus } from './hotels.enums';
import { Hotel, HotelDocument } from './schemas/hotel.schema';
import { RoomAvailability } from './schemas/room-availability.schema';
import { Room } from './schemas/room.schema';

export interface HotelPhotoFile {
  buffer: Buffer;
}

// What StorageService (GEN-08) returns for a saved file.
interface StoredFile {
  url: string;
  storageKey: string;
}

// GEN-08: photos arrive in the "photos" form field; errors name that field.
const PHOTOS_FIELD = 'photos';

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

export interface AvailableRoomResponse {
  id: string;
  roomNumber: string;
  roomType: string;
  maxOccupancy: number;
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
      throw imageLimitReached(MAX_IMAGES_PER_ENTITY);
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

  // GEN-08: JPG or PNG only (detected from the bytes, never the client's type), at most
  // MAX_IMAGE_BYTES each. Multer already enforces the size; checked again so this is safe alone.
  private sniffPhotos(photos: HotelPhotoFile[]) {
    if (photos.length > MAX_IMAGES_PER_ENTITY) {
      throw imageLimitReached(MAX_IMAGES_PER_ENTITY);
    }

    return photos.map((photo) => {
      if (photo.buffer.length > MAX_IMAGE_BYTES) throw imageTooLarge();
      const mimeType = detectImageType(photo.buffer);
      if (!mimeType) throw unsupportedImageType(PHOTOS_FIELD);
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
