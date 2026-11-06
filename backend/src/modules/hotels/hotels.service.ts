import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, isValidObjectId } from 'mongoose';

import { ImageMimeType } from '../../common/schemas/image.schema';
import { sniffImageMimeType } from '../../common/storage/image-mime';
import { StorageService } from '../../common/storage/storage.service';
import type { StoredFile } from '../../common/storage/storage.service';
import { MAX_IMAGES_PER_ENTITY } from '../../config/business.constants';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { CreateHotelDto } from './dto/create-hotel.dto';
import { Hotel, HotelDocument } from './schemas/hotel.schema';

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
  countryCode: string;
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

const validationFailed = (field: string, message: string) =>
  new BadRequestException({
    statusCode: 400,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    details: { [field]: [message] },
  });

@Injectable()
export class HotelsService {
  constructor(
    @InjectModel(Hotel.name) private readonly hotelModel: Model<Hotel>,
    private readonly referenceDataService: ReferenceDataService,
    private readonly storageService: StorageService,
  ) {}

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

  private toResponse(hotel: HotelDocument, countryCode: string): HotelResponse {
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
      images: hotel.images.map((image) => ({
        id: image._id.toString(),
        url: image.url,
        mimeType: image.mimeType,
        sizeBytes: image.sizeBytes,
        uploadedAt: image.uploadedAt,
      })),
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
