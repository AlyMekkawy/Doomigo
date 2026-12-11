import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import {
  ClientSession,
  Connection,
  Model,
  Types,
  isValidObjectId,
} from 'mongoose';

import type {
  AuditActor,
  AuditRecorder,
} from '../../common/audit/audit-recorder';
import { withTransaction } from '../../common/database/with-transaction';
import type { Paginated } from '../../common/dto/pagination-query.dto';
import { CancellationPolicy } from '../../common/schemas/cancellation-policy.schema';
import { Image, ImageMimeType } from '../../common/schemas/image.schema';
import { detectImageType } from '../../common/media/detect-image-type';
import { orderImages } from '../../common/media/photo-order';
import {
  imageLimitReached,
  imageTooLarge,
  unsupportedImageType,
} from '../../common/media/media.errors';
import { StorageService } from '../../common/media/storage.service';
import {
  DEFAULT_PAGE_LIMIT,
  MAX_AVAILABILITY_RANGE_DAYS,
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_ENTITY,
  getBookingCurrency,
} from '../../config/business.constants';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { ProviderType } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { CreateHotelDto } from './dto/create-hotel.dto';
import { CreateRoomAvailabilityDto } from './dto/create-room-availability.dto';
import { CreateRoomDto } from './dto/create-room.dto';
import { UpdateRoomAvailabilityDto } from './dto/update-room-availability.dto';
import { UpdateRoomDto } from './dto/update-room.dto';
import { UpdateHotelPoliciesDto } from './dto/update-hotel-policies.dto';
import { UpdateHotelDto } from './dto/update-hotel.dto';
import { SortOrder } from '../../common/enums/shared.enums';
import {
  AvailabilityStatus,
  HotelSearchSortBy,
  RoomStatus,
} from './hotels.enums';
import { Hotel, HotelDocument } from './schemas/hotel.schema';
import { RoomAvailability } from './schemas/room-availability.schema';
import { Room, RoomDocument } from './schemas/room.schema';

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

export interface CreatedRoomResponse {
  id: string;
  hotelId: string;
  roomNumber: string;
  roomType: string;
  bedCount?: number;
  maxOccupancy: number;
  basePriceMinor: number;
  currency: string;
  images: HotelImageResponse[];
  status: RoomStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface UpdatedRoomResponse extends CreatedRoomResponse {
  repricedNights: number;
}

// A run of consecutive nights with the same status (and reason, when blocked); both ends included.
export interface RoomDateRange {
  startDate: string;
  endDate: string;
  nightCount: number;
  status: AvailabilityStatus;
  blockedReason: string | null;
}

export interface ManagedRoomResponse extends CreatedRoomResponse {
  today: string;
  dateRanges: RoomDateRange[];
}

export interface RoomAvailabilityUpdateResponse {
  hotelId: string;
  roomId: string;
  startDate: string;
  endDate: string;
  removedNights: number;
  repricedNights: number;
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

export interface RoomAvailabilityStatusResponse {
  hotelId: string;
  roomId: string;
  startDate: string;
  endDate: string;
  status: 'BLOCKED' | 'AVAILABLE';
  updatedNights: number;
}

export interface RoomForDeletion {
  roomId: Types.ObjectId;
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

export interface HotelPoliciesResponse {
  hotelId: string;
  checkInTime: string;
  checkOutTime: string;
  cancellationTiers:
    { daysBeforeCheckIn: number; refundPercent: number }[] | null;
  cancellationPolicyVersion: number | null;
  updatedAt: Date;
}

export interface HotelStay {
  checkInDate: string;
  checkOutDate: string;
}

// HTL-15: "type, beds, maximum occupancy, price per night and total stay price". The price is
// the room's current price per night (HTL-03/HTL-05), the one HTL-16 charges for each night.
export interface AvailableRoomResponse {
  id: string;
  roomNumber: string;
  roomType: string;
  bedCount?: number;
  maxOccupancy: number;
  bedConfiguration?: string;
  amenities: string[];
  images: HotelImageResponse[];
  currency: string;
  pricePerNightMinor: number;
  nightCount: number;
  totalMinor: number;
  nights: { localDate: string; priceMinor: number }[];
}

// HTL-15: GET /api/hotels/:id/rooms/available, the free rooms for the stay, one page at a time.
export interface AvailableRoomsPage extends Paginated<AvailableRoomResponse> {
  hotelId: string;
  checkInDate: string;
  checkOutDate: string;
  nightCount: number;
}

// HTL-11: the search request, already validated (SearchHotelsQueryDto).
export interface HotelSearchCriteria {
  cityId?: string;
  countryCode?: string;
  checkInDate: string;
  checkOutDate: string;
  guests: number;
  rooms: number;
  page: number;
  limit: number;
  // HTL-12: inclusive bounds on the price per night of the cheapest qualifying room.
  minPriceMinor?: number;
  maxPriceMinor?: number;
  // HTL-12: only rated hotels whose average rating is at least this.
  minRating?: number;
  sortBy?: HotelSearchSortBy;
  sortOrder?: SortOrder;
}

// HTL-12: what a search result is ordered by.
export interface SearchOrderKey {
  id: string;
  name: string;
  avgRating: number;
  pricePerNightMinor: number;
}

// HTL-11: one hotel in the results. freeRoomCount: its rooms free for the whole stay.
// HTL-12: pricePerNightMinor: the current price per night of the cheapest of those rooms.
export interface HotelSearchResult {
  id: string;
  name: string;
  address: string;
  cityId: string;
  countryCode: string | null;
  starRating?: number;
  amenities: string[];
  image: HotelImageResponse | null;
  checkInTime: string;
  checkOutTime: string;
  avgRating: number;
  reviewCount: number;
  freeRoomCount: number;
  pricePerNightMinor: number;
  currency: string;
}

// BON-02: a hotel as the favourites list shows it.
export interface HotelSummary {
  id: string;
  name: string;
  address: string;
  cityId: string;
  starRating?: number;
  image: HotelImageResponse | null;
  avgRating: number;
  reviewCount: number;
}

// HTL-16 / HTL-18 / PAY-02: an active hotel as a new reservation reads it, with the policies the
// reservation snapshots.
export interface HotelForBooking {
  id: Types.ObjectId;
  name: string;
  timeZone: string;
  checkInTime: string;
  checkOutTime: string;
  houseRules: string | null;
  cancellationPolicy: CancellationPolicy | null;
}

// HTL-16 / HTL-18: a room as the reservation reads it inside its transaction.
export interface RoomForBooking {
  id: Types.ObjectId;
  hotelId: Types.ObjectId;
  roomNumber: string;
  roomType: string;
  maxOccupancy: number;
  basePriceMinor: number;
  currency: string;
  bookable: boolean;
}

export interface HotelDetails extends HotelResponse {
  houseRules?: string;
  cancellationPolicy: CancellationPolicy | null;
  // HTL-02 / GEN-05: one page of the rooms free for the stay; null without a stay.
  availableRooms: Paginated<AvailableRoomResponse> | null;
}

interface StoredNight {
  roomId: Types.ObjectId;
  localDate: string;
  priceMinor: number;
}

type StoredRoom = Room & { _id: Types.ObjectId };

const MONGO_DUPLICATE_KEY = 11000;
const HOURS_PER_DAY = 24;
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

const roomNotFound = () =>
  new NotFoundException({
    statusCode: 404,
    code: 'NOT_FOUND',
    message: 'Room not found',
  });

const availabilityOverlap = () => {
  const message =
    'The date range overlaps availability already defined for this room';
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

// Nights the moderator may change; held and booked nights belong to reservations.
const EDITABLE_NIGHT_STATUSES = [
  AvailabilityStatus.AVAILABLE,
  AvailabilityStatus.BLOCKED,
];
const RESERVED_NIGHT_STATUSES = [
  AvailabilityStatus.HELD,
  AvailabilityStatus.BOOKED,
];

const roomHasFutureBookings = (dates: string[]) =>
  new ConflictException({
    statusCode: 409,
    code: 'ROOM_HAS_FUTURE_BOOKINGS',
    message: `This change overlaps reservations on: ${dates.join(', ')}`,
  });

export const roomHasBeenReserved = () =>
  new ConflictException({
    statusCode: 409,
    code: 'ROOM_HAS_BEEN_RESERVED',
    message: 'A room that has been reserved cannot be deleted',
  });

const roomNumberTaken = () =>
  new ConflictException({
    statusCode: 409,
    code: 'ROOM_NUMBER_TAKEN',
    message: 'This room number is already used in this hotel',
    details: { roomNumber: ['This room number is already used in this hotel'] },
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
    images: (room.images ?? []).map(toImageResponse),
    status: room.status,
    createdAt,
    updatedAt,
  };
};

export const todayInZone = (timeZone: string, now = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

const nextDate = (date: string): string =>
  new Date(Date.parse(date) + MS_PER_DAY).toISOString().slice(0, 10);

type RoomNight = Pick<RoomDateRange, 'status'> & {
  localDate: string;
  blockedReason?: string | null;
};

// Date-ordered nights → runs of consecutive dates that share a status and blocked reason.
export const toDateRanges = (nights: RoomNight[]): RoomDateRange[] => {
  const ranges: RoomDateRange[] = [];
  for (const { localDate, status, blockedReason = null } of nights) {
    const last = ranges[ranges.length - 1];
    if (
      last &&
      last.status === status &&
      last.blockedReason === (blockedReason ?? null) &&
      nextDate(last.endDate) === localDate
    ) {
      last.endDate = localDate;
      last.nightCount += 1;
    } else {
      ranges.push({
        startDate: localDate,
        endDate: localDate,
        nightCount: 1,
        status,
        blockedReason: blockedReason ?? null,
      });
    }
  }
  return ranges;
};

export const countNights = ({ checkInDate, checkOutDate }: HotelStay): number =>
  (Date.parse(checkOutDate) - Date.parse(checkInDate)) / MS_PER_DAY;

// GEN-05: one page of an already ordered list.
export const pageOf = <T>(
  items: T[],
  page: number,
  limit: number,
): Paginated<T> => ({
  items: items.slice((page - 1) * limit, page * limit),
  page,
  limit,
  total: items.length,
});

// The nights of a stay: checkInDate up to, not including, checkOutDate.
export const stayNights = (stay: HotelStay): string[] =>
  Array.from({ length: countNights(stay) }, (_, index) =>
    addDays(stay.checkInDate, index),
  );

// HTL-11 / HTL-15 / HTL-18: a night a new stay can use. AVAILABLE, or HELD by a hold that has
// already ended but that the expiry sweep has not released yet: HTL-18 says only "an unexpired
// hold" blocks a room.
export const freeNightCondition = (now: Date) => ({
  $or: [
    { status: AvailabilityStatus.AVAILABLE },
    { status: AvailabilityStatus.HELD, heldUntil: { $lte: now } },
  ],
});

// HTL-11: whether `rooms` of the free rooms can hold `guests` together. The best choice is the
// rooms with the largest maximum occupancies, so only those are summed.
export const freeRoomsCoverGuests = (
  occupancies: number[],
  rooms: number,
  guests: number,
): boolean =>
  occupancies.length >= rooms &&
  [...occupancies]
    .sort((a, b) => b - a)
    .slice(0, rooms)
    .reduce((sum, occupancy) => sum + occupancy, 0) >= guests;

// HTL-12: whether a price is within the inclusive bounds (either may be absent).
export const priceWithinBounds = (
  priceMinor: number,
  {
    minPriceMinor,
    maxPriceMinor,
  }: Pick<HotelSearchCriteria, 'minPriceMinor' | 'maxPriceMinor'>,
): boolean =>
  (minPriceMinor === undefined || priceMinor >= minPriceMinor) &&
  (maxPriceMinor === undefined || priceMinor <= maxPriceMinor);

const compareText = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

// HTL-12: sorts by the chosen key and direction. Unrated hotels keep their stored average of 0.
// Ties go by name, then id (both ascending), so the order, and therefore paging, is stable.
export const orderSearchResults = <T extends SearchOrderKey>(
  hotels: T[],
  sortBy: HotelSearchSortBy = HotelSearchSortBy.NAME,
  sortOrder: SortOrder = SortOrder.ASC,
): T[] => {
  const direction = sortOrder === SortOrder.DESC ? -1 : 1;
  const byName = (a: T, b: T) =>
    compareText(a.name, b.name) || compareText(a.id, b.id);
  const key = (hotel: T): number =>
    sortBy === HotelSearchSortBy.PRICE
      ? hotel.pricePerNightMinor
      : hotel.avgRating;
  return [...hotels].sort((a, b) => {
    if (sortBy === HotelSearchSortBy.NAME) return direction * byName(a, b);
    return direction * (key(a) - key(b)) || byName(a, b);
  });
};

// The earliest calendar date anywhere right now (UTC-12): a date before it is in the past in
// every time zone.
const EARLIEST_ZONE = 'Etc/GMT+12';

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
    @InjectConnection() private readonly connection: Connection,
  ) {}

  // GEN-10: the review module recomputes these from the visible reviews after a review is
  // hidden or deleted; the hotel module owns the fields.
  async setReviewStats(
    hotelId: Types.ObjectId,
    reviewCount: number,
    avgRating: number,
    session: ClientSession,
  ): Promise<void> {
    await this.hotelModel
      .updateOne(
        { _id: hotelId },
        { $set: { reviewCount, avgRating } },
        { session },
      )
      .exec();
  }

  // HTL-09, HTL-10: existing bookings keep the policy they were snapshotted with.
  // TODO(SCHEMA cancellation-policy SERVICE-RULE): write AuditLog POLICY_UPDATED on every PUT.
  // AuditService lives in AdministrationModule, which already imports HotelsModule, so the
  // dependency direction needs a reviewed decision first (ARCHITECTURE.md §2, §5).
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
      throw validationFailed(
        'body',
        'At least one field to change is required',
      );
    }
    await this.findManagedHotel(hotelId, moderatorUserId);

    const set: Record<string, unknown> = {};
    if (checkInTime !== undefined) set.checkInTime = checkInTime;
    if (checkOutTime !== undefined) set.checkOutTime = checkOutTime;
    if (cancellationTiers !== undefined) {
      // The stored policy follows the shared refund rule (hours); the API speaks days.
      // The version is incremented inside the update so parallel PUTs never reuse one.
      // $mergeObjects builds a new object, so the old policy is replaced as a whole (an
      // object literal in a pipeline $set would be merged into it, keeping a stale
      // description). $literal keeps the moderator's values from being read as expressions.
      set.cancellationPolicy = {
        $mergeObjects: [
          {
            $literal: {
              refundable: cancellationTiers.length > 0,
              tiers: [...cancellationTiers]
                .sort((a, b) => b.daysBeforeCheckIn - a.daysBeforeCheckIn)
                .map((tier) => ({
                  minHoursBefore: tier.daysBeforeCheckIn * HOURS_PER_DAY,
                  refundPercent: tier.refundPercent,
                  flatFeeMinor: 0,
                })),
            },
          },
          {
            version: {
              $add: [{ $ifNull: ['$cancellationPolicy.version', 0] }, 1],
            },
            updatedAt: '$$NOW',
          },
        ],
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

  // HTL-03: the room number is unique per hotel; the unique index settles races.
  // GEN-08: optional photos are checked before anything is stored, and stored files are
  // deleted again if the room cannot be saved.
  async createRoom(
    hotelId: string,
    moderatorUserId: string,
    dto: CreateRoomDto,
    photos: HotelPhotoFile[] = [],
  ): Promise<CreatedRoomResponse> {
    const hotel = await this.findManagedHotel(hotelId, moderatorUserId);
    const sniffedPhotos = this.sniffPhotos(photos);

    const stored: StoredFile[] = [];
    try {
      const images = await this.storePhotos(sniffedPhotos, stored);
      const room = await this.roomModel.create({
        hotelId: hotel._id,
        roomNumber: dto.roomNumber,
        roomType: dto.roomType,
        bedCount: dto.bedCount,
        maxOccupancy: dto.maxOccupancy,
        basePriceMinor: dto.basePriceMinor,
        currency: getBookingCurrency(),
        images,
      });
      return toRoomResponse(room);
    } catch (error) {
      await this.deleteStoredFiles(stored.map((file) => file.storageKey));
      if ((error as { code?: number })?.code === MONGO_DUPLICATE_KEY) {
        throw roomNumberTaken();
      }
      throw error;
    }
  }

  // HTL-04: defines bookable nights [startDate, endDate]; the whole range is refused if any
  // night already has a row. The unique {roomId, localDate} index settles races.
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
      // A concurrent request took a night: undo what this request inserted.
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

  // HTL-05 / HTL-06: one room of the moderator's hotel for its edit page, deactivated ones
  // included (they can still be deleted), with its nights from today in the hotel's zone as
  // runs. Deleted rooms, unknown ids and rooms of another hotel -> 404.
  async getManagedRoom(
    hotelId: string,
    roomId: string,
    moderatorUserId: string,
  ): Promise<ManagedRoomResponse> {
    const hotel = await this.findManagedHotel(hotelId, moderatorUserId);
    if (!isValidObjectId(roomId)) throw roomNotFound();

    const room = await this.roomModel
      .findOne({ _id: roomId, hotelId: hotel._id, deletedAt: null })
      .exec();
    if (!room) throw roomNotFound();

    const today = todayInZone(hotel.timeZone);
    const nights = await this.availabilityModel
      .find({ roomId: room._id, localDate: { $gte: today } })
      .sort({ localDate: 1 })
      .select({ localDate: 1, status: 1, blockedReason: 1 })
      .lean<RoomNight[]>()
      .exec();

    return { ...toRoomResponse(room), today, dateRanges: toDateRanges(nights) };
  }

  // HTL-05: beds, occupancy and price. A price change reaches only nights from today that
  // are not held or booked, so existing reservations keep the price they were made at.
  async updateRoom(
    hotelId: string,
    roomId: string,
    moderatorUserId: string,
    dto: UpdateRoomDto,
  ): Promise<UpdatedRoomResponse> {
    const { bedCount, maxOccupancy, basePriceMinor, status, photoOrder } = dto;
    if (
      bedCount === undefined &&
      maxOccupancy === undefined &&
      basePriceMinor === undefined &&
      status === undefined &&
      photoOrder === undefined
    ) {
      throw validationFailed(
        'body',
        'At least one field to change is required',
      );
    }
    if (
      status !== undefined &&
      (bedCount !== undefined ||
        maxOccupancy !== undefined ||
        basePriceMinor !== undefined ||
        photoOrder !== undefined)
    ) {
      throw validationFailed(
        'status',
        'Deactivate a room on its own, without other changes',
      );
    }

    const hotel = await this.findManagedHotel(hotelId, moderatorUserId);
    await this.findManagedRoom(hotelId, roomId);

    if (status === RoomStatus.INACTIVE) {
      return this.deactivateRoom(hotelId, roomId, hotel.timeZone);
    }

    const changes: Partial<
      Pick<Room, 'bedCount' | 'maxOccupancy' | 'basePriceMinor' | 'images'>
    > = {};
    if (bedCount !== undefined) changes.bedCount = bedCount;
    if (maxOccupancy !== undefined) changes.maxOccupancy = maxOccupancy;
    if (basePriceMinor !== undefined) changes.basePriceMinor = basePriceMinor;
    if (photoOrder !== undefined) {
      const current = await this.roomModel
        .findById(roomId)
        .select({ images: 1 })
        .lean<Pick<Room, 'images'>>()
        .exec();
      const ordered = orderImages(current?.images ?? [], photoOrder);
      if (!ordered) {
        throw validationFailed(
          'photoOrder',
          "List each of the room's photos exactly once",
        );
      }
      changes.images = ordered;
    }

    const room = await this.roomModel
      .findOneAndUpdate(
        {
          _id: roomId,
          hotelId,
          status: RoomStatus.ACTIVE,
          deletedAt: null,
        },
        { $set: changes },
        { new: true },
      )
      .exec();
    if (!room) throw roomNotFound();

    let repricedNights = 0;
    if (basePriceMinor !== undefined) {
      const result = await this.availabilityModel
        .updateMany(
          {
            roomId: room._id,
            localDate: { $gte: todayInZone(hotel.timeZone) },
            status: { $in: EDITABLE_NIGHT_STATUSES },
          },
          { $set: { priceMinor: basePriceMinor } },
        )
        .exec();
      repricedNights = result.modifiedCount;
    }

    return { ...toRoomResponse(room), repricedNights };
  }

  // HTL-06: deactivation is refused while a night from today onward is held or booked.
  // One transaction checks for reservations, marks the room INACTIVE and writes its
  // AVAILABLE nights from today. A hold flips AVAILABLE nights to HELD in its own
  // transaction (SCHEMA.md §7.1), so a hold racing this one writes the same nights and one
  // of the two retries and sees the other's result: never an inactive room with a reservation.
  private async deactivateRoom(
    hotelId: string,
    roomId: string,
    timeZone: string,
  ): Promise<UpdatedRoomResponse> {
    const roomObjectId = new Types.ObjectId(roomId);
    const fromToday = { $gte: todayInZone(timeZone) };

    const room = await withTransaction(this.connection, async (session) => {
      await this.assertNoReservations(roomObjectId, fromToday, session);
      const updated = await this.roomModel
        .findOneAndUpdate(
          {
            _id: roomObjectId,
            hotelId,
            status: RoomStatus.ACTIVE,
            deletedAt: null,
          },
          { $set: { status: RoomStatus.INACTIVE } },
          { new: true, session },
        )
        .exec();
      if (!updated) throw roomNotFound();
      await this.lockAvailableNights(roomObjectId, fromToday, session);
      return updated;
    });

    return { ...toRoomResponse(room), repricedNights: 0 };
  }

  // 409 ROOM_HAS_FUTURE_BOOKINGS listing the HELD or BOOKED nights in the range.
  private async assertNoReservations(
    roomId: Types.ObjectId,
    localDate: { $gte: string; $lte?: string },
    session?: ClientSession,
  ): Promise<void> {
    const reserved = await this.availabilityModel
      .find({ roomId, localDate, status: { $in: RESERVED_NIGHT_STATUSES } })
      .sort({ localDate: 1 })
      .select({ localDate: 1 })
      .session(session ?? null)
      .lean<{ localDate: string }[]>()
      .exec();
    if (reserved.length > 0) {
      throw roomHasFutureBookings(reserved.map((night) => night.localDate));
    }
  }

  // Writes the room's AVAILABLE nights in the range inside `session` without changing them,
  // so a concurrent transaction that holds one of them conflicts with this one.
  private async lockAvailableNights(
    roomId: Types.ObjectId,
    localDate: { $gte: string; $lte?: string },
    session: ClientSession,
  ): Promise<void> {
    await this.availabilityModel
      .updateMany(
        { roomId, localDate, status: AvailabilityStatus.AVAILABLE },
        { $currentDate: { updatedAt: true } },
        { session, timestamps: false },
      )
      .exec();
  }

  // HTL-22 / ACC-11: only the hotel assigned to this moderator, and only while it is active.
  // Another hotel (or a malformed id) -> 403 FORBIDDEN; their deactivated hotel -> 404.
  async assertManagedHotel(
    hotelId: string,
    moderatorUserId: string,
  ): Promise<void> {
    await this.findManagedHotel(hotelId, moderatorUserId);
  }

  // HTL-08: every active room of the moderator's hotel with its stored nights in the range.
  async listRoomNights(
    hotelId: string,
    moderatorUserId: string,
    startDate: string,
    endDate: string,
    { page, limit }: { page: number; limit: number },
    roomType?: string,
  ): Promise<{
    rooms: ManagedRoomAvailability[];
    total: number;
    roomTypes: string[];
  }> {
    const hotel = await this.findManagedHotel(hotelId, moderatorUserId);

    // GEN-05: one page of rooms (rows), in natural room-number order ("2" before "10", which a
    // database sort cannot do), so only that page's nights are read.
    const allRooms = await this.roomModel
      .find({ hotelId: hotel._id, status: RoomStatus.ACTIVE, deletedAt: null })
      .select({ roomNumber: 1, roomType: 1 })
      .lean<{ _id: Types.ObjectId; roomNumber: string; roomType: string }[]>()
      .exec();
    // M-15's type filter, applied before paging so `total` counts only the matching rooms.
    const matching = roomType
      ? allRooms.filter((room) => room.roomType === roomType)
      : allRooms;
    const rooms = matching
      .sort(
        (a, b) =>
          a.roomNumber.localeCompare(b.roomNumber, undefined, {
            numeric: true,
          }) || a._id.toString().localeCompare(b._id.toString()),
      )
      .slice((page - 1) * limit, page * limit);
    const nights = await this.availabilityModel
      .find({
        hotelId: hotel._id,
        roomId: { $in: rooms.map((room) => room._id) },
        localDate: { $gte: startDate, $lte: endDate },
      })
      .sort({ localDate: 1 })
      .select({
        roomId: 1,
        localDate: 1,
        status: 1,
        bookingId: 1,
        blockedReason: 1,
      })
      .lean<(ManagedRoomNight & { roomId: Types.ObjectId })[]>()
      .exec();

    // Grouped once, so the work grows with rooms + nights, not rooms × nights.
    const nightsByRoom = new Map<string, ManagedRoomNight[]>();
    for (const {
      roomId,
      localDate,
      status,
      bookingId,
      blockedReason,
    } of nights) {
      const key = roomId.toString();
      const list = nightsByRoom.get(key) ?? [];
      list.push({
        localDate,
        status,
        bookingId: bookingId ?? null,
        blockedReason: blockedReason ?? null,
      });
      nightsByRoom.set(key, list);
    }

    return {
      rooms: rooms.map((room) => ({
        roomId: room._id.toString(),
        roomNumber: room.roomNumber,
        roomType: room.roomType,
        nights: nightsByRoom.get(room._id.toString()) ?? [],
      })),
      total: matching.length,
      // Every type the hotel's active rooms use, for the filter's options.
      roomTypes: [...new Set(allRooms.map((room) => room.roomType))].sort(
        (a, b) => a.localeCompare(b),
      ),
    };
  }

  // HTL-06: the room's moderator checks, before the booking module looks for bookings.
  async findRoomForDeletion(
    hotelId: string,
    roomId: string,
    moderatorUserId: string,
  ): Promise<RoomForDeletion> {
    await this.findManagedHotel(hotelId, moderatorUserId);

    if (!isValidObjectId(roomId)) throw roomNotFound();
    const room = await this.roomModel
      .findOne({ _id: roomId, hotelId, deletedAt: null })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }>()
      .exec();
    if (!room) throw roomNotFound();

    return { roomId: room._id };
  }

  // HTL-06: only a never-reserved room can go (the caller has checked its bookings). One
  // transaction checks the nights, soft-deletes the room and deletes its open nights.
  // Deleting those nights is also what makes a concurrent hold on any of them conflict with
  // this transaction (see deactivateRoom), so a room is never deleted under a new reservation.
  async softDeleteRoom(
    hotelId: string,
    { roomId }: RoomForDeletion,
  ): Promise<void> {
    await withTransaction(this.connection, async (session) => {
      const reserved = await this.availabilityModel
        .exists({
          roomId,
          $or: [
            { status: { $in: RESERVED_NIGHT_STATUSES } },
            { bookingId: { $ne: null } },
          ],
        })
        .session(session)
        .exec();
      if (reserved) throw roomHasBeenReserved();

      const room = await this.roomModel
        .findOneAndUpdate(
          { _id: roomId, hotelId, deletedAt: null },
          { $set: { status: RoomStatus.INACTIVE, deletedAt: new Date() } },
          { session },
        )
        .exec();
      if (!room) throw roomNotFound();

      await this.availabilityModel
        .deleteMany(
          { roomId, status: { $in: EDITABLE_NIGHT_STATUSES } },
          { session },
        )
        .exec();
    });
  }

  // HTL-05, HTL-06: remove, reprice, block or unblock a range of nights. Nights with a
  // reservation are never changed. Removing or blocking a range that contains one is refused
  // (409) and changes nothing: the check and the write share one transaction, and the write
  // covers every AVAILABLE night, so a hold arriving meanwhile conflicts with it.
  async updateRoomAvailability(
    hotelId: string,
    roomId: string,
    moderatorUserId: string,
    dto: UpdateRoomAvailabilityDto,
  ): Promise<RoomAvailabilityUpdateResponse | RoomAvailabilityStatusResponse> {
    const { startDate, endDate, remove, priceMinor, status, blockedReason } =
      dto;
    const actions = [remove, priceMinor, status].filter(
      (value) => value !== undefined,
    );
    if (actions.length !== 1) {
      throw validationFailed(
        'remove',
        'Send exactly one of remove: true, priceMinor, or status',
      );
    }
    if (blockedReason !== undefined && status !== 'BLOCKED') {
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

    if (status !== undefined) {
      // Blocking also re-blocks already BLOCKED nights, so a new reason replaces the old one.
      // Unblocking touches only BLOCKED nights and needs no reservation check.
      const updatedNights =
        status === 'BLOCKED'
          ? await withTransaction(this.connection, async (session) => {
              await this.assertNoReservations(
                room._id,
                nights.localDate,
                session,
              );
              const result = await this.availabilityModel
                .updateMany(
                  { ...nights, status: { $in: EDITABLE_NIGHT_STATUSES } },
                  {
                    $set: {
                      status: AvailabilityStatus.BLOCKED,
                      blockedReason: blockedReason ?? null,
                    },
                  },
                  { session },
                )
                .exec();
              return result.modifiedCount;
            })
          : (
              await this.availabilityModel
                .updateMany(
                  { ...nights, status: AvailabilityStatus.BLOCKED },
                  {
                    $set: {
                      status: AvailabilityStatus.AVAILABLE,
                      blockedReason: null,
                    },
                  },
                )
                .exec()
            ).modifiedCount;

      return {
        hotelId: hotel._id.toString(),
        roomId: room._id.toString(),
        startDate,
        endDate,
        status,
        updatedNights,
      };
    }

    let removedNights = 0;
    let repricedNights = 0;
    if (remove === true) {
      removedNights = await withTransaction(
        this.connection,
        async (session) => {
          await this.assertNoReservations(room._id, nights.localDate, session);
          const result = await this.availabilityModel
            .deleteMany(
              { ...nights, status: { $in: EDITABLE_NIGHT_STATUSES } },
              { session },
            )
            .exec();
          return result.deletedCount;
        },
      );
    } else {
      const result = await this.availabilityModel
        .updateMany(
          { ...nights, status: { $in: EDITABLE_NIGHT_STATUSES } },
          { $set: { priceMinor } },
        )
        .exec();
      repricedNights = result.modifiedCount;
    }

    return {
      hotelId: hotel._id.toString(),
      roomId: room._id.toString(),
      startDate,
      endDate,
      removedNights,
      repricedNights,
    };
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
    actor?: AuditActor,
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

      const fields = {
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
      };
      // GEN-07: with the audit recorder registered (always, in the app), the hotel and its
      // audit entry commit together; a failed entry also removes the stored photos below.
      const recorder = this.auditRecorder;
      const hotel = recorder
        ? await this.insertHotelAudited(fields, recorder, actor)
        : await this.hotelModel.create(fields);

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
      photoOrder,
    } = dto;
    if (
      photos.length === 0 &&
      Object.values(dto).every((value) => value === undefined)
    ) {
      throw validationFailed(
        'body',
        'At least one field to change is required',
      );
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
    const currentIds = new Set(
      currentImages.map((image) => image._id.toString()),
    );
    if ([...removedIds].some((id) => !currentIds.has(id))) {
      throw validationFailed(
        'removePhotoIds',
        'Each photo to remove must belong to this hotel',
      );
    }
    const remaining = currentImages.filter(
      (image) => !removedIds.has(image._id.toString()),
    );
    const keptImages =
      photoOrder === undefined ? remaining : orderImages(remaining, photoOrder);
    if (!keptImages) {
      throw validationFailed(
        'photoOrder',
        "List each of the hotel's remaining photos exactly once",
      );
    }
    const reordered = keptImages.some((image, i) => image !== remaining[i]);

    const sniffedPhotos = this.sniffPhotos(photos);
    if (keptImages.length + sniffedPhotos.length > MAX_IMAGES_PER_ENTITY) {
      throw imageLimitReached(MAX_IMAGES_PER_ENTITY);
    }

    const photosChange =
      sniffedPhotos.length > 0 || removedIds.size > 0 || reordered;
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

  // HTL-02: with a stay, availableRooms is one page of the free rooms (GEN-05): `rooms` picks
  // it (defaults: the first page of 10), the same list GET /api/hotels/:id/rooms/available pages.
  async getDetails(
    id: string,
    stay?: HotelStay,
    rooms: { page: number; limit: number } = {
      page: 1,
      limit: DEFAULT_PAGE_LIMIT,
    },
  ): Promise<HotelDetails> {
    const hotel = await this.findActiveHotelForStay(id, stay);

    const [city, freeRooms] = await Promise.all([
      this.referenceDataService.findCityById(hotel.cityId),
      stay ? this.findAvailableRooms(hotel._id, stay) : null,
    ]);
    const availableRooms = freeRooms
      ? pageOf(freeRooms, rooms.page, rooms.limit)
      : null;

    return {
      ...this.toResponse(hotel, city?.countryCode ?? null),
      houseRules: hotel.houseRules,
      cancellationPolicy: hotel.cancellationPolicy
        ? toCancellationPolicyResponse(hotel.cancellationPolicy)
        : null,
      availableRooms,
    };
  }

  // HTL-02 / HTL-15: an active hotel (unknown, malformed or deactivated → 404, ACC-15) and, when
  // a stay is given, a check-in that is not before today in the hotel's own zone (→ 400).
  private async findActiveHotelForStay(
    id: string,
    stay?: HotelStay,
  ): Promise<HotelDocument> {
    if (!isValidObjectId(id)) throw hotelNotFound();

    const hotel = await this.hotelModel
      .findOne({ _id: id, isActive: true })
      .exec();
    if (!hotel) throw hotelNotFound();

    if (stay && stay.checkInDate < todayInZone(hotel.timeZone)) {
      throw validationFailed(
        'checkInDate',
        'Check-in date cannot be in the past',
      );
    }
    return hotel;
  }

  // HTL-15 (Project Description §8.5): GET /api/hotels/:id/rooms/available. The same rooms as
  // the details' availableRooms (findAvailableRooms), after the same hotel and date checks, one
  // page at a time (GEN-05).
  async listAvailableRooms(
    id: string,
    stay: HotelStay,
    page: number,
    limit: number,
  ): Promise<AvailableRoomsPage> {
    const hotel = await this.findActiveHotelForStay(id, stay);
    const rooms = await this.findAvailableRooms(hotel._id, stay);
    return {
      hotelId: hotel._id.toString(),
      checkInDate: stay.checkInDate,
      checkOutDate: stay.checkOutDate,
      nightCount: countNights(stay),
      ...pageOf(rooms, page, limit),
    };
  }

  // HTL-02 / HTL-15: the hotel's rooms free for every night of the stay.
  async findAvailableRooms(
    hotelId: Types.ObjectId,
    stay: HotelStay,
    now = new Date(),
  ): Promise<AvailableRoomResponse[]> {
    const nights = await this.availabilityModel
      .find({
        hotelId,
        localDate: { $gte: stay.checkInDate, $lt: stay.checkOutDate },
        ...freeNightCondition(now),
      })
      .sort({ localDate: 1 })
      .select({ roomId: 1, localDate: 1 })
      .lean<Pick<StoredNight, 'roomId' | 'localDate'>[]>()
      .exec();

    const nightsByRoom = new Map<string, string[]>();
    for (const night of nights) {
      const key = night.roomId.toString();
      nightsByRoom.set(key, [
        ...(nightsByRoom.get(key) ?? []),
        night.localDate,
      ]);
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

    // HTL-15 / HTL-16: each night costs the room's current price per night, so the total shown
    // here is what booking the room now would cost.
    return rooms.map((room) => ({
      id: room._id.toString(),
      roomNumber: room.roomNumber,
      roomType: room.roomType,
      bedCount: room.bedCount,
      maxOccupancy: room.maxOccupancy,
      bedConfiguration: room.bedConfiguration,
      amenities: room.amenities,
      images: room.images.map(toImageResponse),
      currency: room.currency,
      pricePerNightMinor: room.basePriceMinor,
      nightCount,
      totalMinor: nightCount * room.basePriceMinor,
      nights: (nightsByRoom.get(room._id.toString()) ?? []).map(
        (localDate) => ({ localDate, priceMinor: room.basePriceMinor }),
      ),
    }));
  }

  // HTL-11: "search hotels by city or country, check-in date, check-out date, number of guests
  // and number of rooms (default 1). It shall list active hotels that have at least that many
  // rooms free for the whole stay whose combined maximum occupancy covers the guests. Check-out
  // must be after check-in, and check-in cannot be in the past."
  // A room is free for the stay when every night is free (freeNightCondition: not blocked,
  // booked or held by an unexpired hold) and the room is active and not deleted (HTL-06).
  // Check-in is checked in each hotel's own time zone: a date already past everywhere is a 400;
  // a hotel where it has already passed locally is left out.
  // HTL-12: "filter hotel results by an inclusive minimum and maximum price per night (price of
  // the cheapest qualifying room) and by minimum average rating (1-5; unrated hotels are excluded
  // when a rating filter is set), and sort the results by that price or by rating". A qualifying
  // room is one of the free rooms above; its price is its current price per night (as HTL-15).
  async searchHotels(
    criteria: HotelSearchCriteria,
    now = new Date(),
  ): Promise<Paginated<HotelSearchResult>> {
    const { page, limit } = criteria;
    const empty = { items: [], page, limit, total: 0 };
    if (criteria.checkInDate < todayInZone(EARLIEST_ZONE, now)) {
      throw validationFailed(
        'checkInDate',
        'Check-in date cannot be in the past',
      );
    }

    const countryByCity = await this.resolveSearchCities(criteria);
    if (countryByCity.size === 0) return empty;

    const hotels = await this.hotelModel
      .find({ cityId: { $in: [...countryByCity.keys()] }, isActive: true })
      .select({ timeZone: 1 })
      .lean<{ _id: Types.ObjectId; timeZone: string }[]>()
      .exec();
    const hotelIds = hotels
      .filter(
        (hotel) => criteria.checkInDate >= todayInZone(hotel.timeZone, now),
      )
      .map((hotel) => hotel._id);
    if (hotelIds.length === 0) return empty;

    const nightCount = countNights(criteria);
    const freeRooms = await this.availabilityModel
      .aggregate<{
        _id: Types.ObjectId;
        occupancies: number[];
        cheapestPriceMinor: number;
        currency: string;
      }>([
        {
          $match: {
            hotelId: { $in: hotelIds },
            localDate: {
              $gte: criteria.checkInDate,
              $lt: criteria.checkOutDate,
            },
            ...freeNightCondition(now),
          },
        },
        {
          $group: {
            _id: '$roomId',
            hotelId: { $first: '$hotelId' },
            nights: { $sum: 1 },
          },
        },
        { $match: { nights: nightCount } },
        {
          $lookup: {
            from: this.roomModel.collection.name,
            localField: '_id',
            foreignField: '_id',
            as: 'room',
            pipeline: [
              { $match: { status: RoomStatus.ACTIVE, deletedAt: null } },
              {
                $project: { maxOccupancy: 1, basePriceMinor: 1, currency: 1 },
              },
            ],
          },
        },
        { $unwind: '$room' },
        {
          $group: {
            _id: '$hotelId',
            occupancies: { $push: '$room.maxOccupancy' },
            // HTL-12: "price of the cheapest qualifying room".
            cheapestPriceMinor: { $min: '$room.basePriceMinor' },
            currency: { $first: '$room.currency' },
          },
        },
      ])
      .exec();

    // HTL-11 guests and rooms, then the HTL-12 price bounds.
    const qualifying = new Map(
      freeRooms
        .filter(
          (hotel) =>
            freeRoomsCoverGuests(
              hotel.occupancies,
              criteria.rooms,
              criteria.guests,
            ) && priceWithinBounds(hotel.cheapestPriceMinor, criteria),
        )
        .map((hotel) => [hotel._id.toString(), hotel]),
    );
    if (qualifying.size === 0) return empty;

    // HTL-12: "unrated hotels are excluded when a rating filter is set".
    const filter = {
      _id: { $in: [...qualifying.keys()] },
      isActive: true,
      ...(criteria.minRating !== undefined && {
        reviewCount: { $gt: 0 },
        avgRating: { $gte: criteria.minRating },
      }),
    };
    // The price is not stored on the hotel, so the candidates (already limited to the searched
    // places and to hotels with free rooms) are ordered here and the page is cut from that order.
    const candidates = await this.hotelModel
      .find(filter)
      .select({ name: 1, avgRating: 1 })
      .lean<{ _id: Types.ObjectId; name: string; avgRating: number }[]>()
      .exec();
    const ordered = orderSearchResults(
      candidates.map((hotel) => ({
        id: hotel._id.toString(),
        name: hotel.name,
        avgRating: hotel.avgRating,
        pricePerNightMinor:
          qualifying.get(hotel._id.toString())?.cheapestPriceMinor ?? 0,
      })),
      criteria.sortBy,
      criteria.sortOrder,
    );
    const total = ordered.length;
    const pageIds = ordered
      .slice((page - 1) * limit, page * limit)
      .map((hotel) => hotel.id);
    const byId = new Map(
      pageIds.length === 0
        ? []
        : (
            await this.hotelModel
              .find({ _id: { $in: pageIds }, isActive: true })
              .exec()
          ).map((hotel) => [hotel._id.toString(), hotel] as const),
    );
    const matches = pageIds.flatMap((id) => {
      const hotel = byId.get(id);
      return hotel ? [hotel] : [];
    });

    return {
      items: matches.map((hotel) => ({
        id: hotel._id.toString(),
        name: hotel.name,
        address: hotel.address,
        cityId: hotel.cityId,
        countryCode: countryByCity.get(hotel.cityId) ?? null,
        starRating: hotel.starRating,
        amenities: hotel.amenities,
        image: hotel.images[0] ? toImageResponse(hotel.images[0]) : null,
        checkInTime: hotel.checkInTime,
        checkOutTime: hotel.checkOutTime,
        avgRating: hotel.avgRating,
        reviewCount: hotel.reviewCount,
        freeRoomCount:
          qualifying.get(hotel._id.toString())?.occupancies.length ?? 0,
        pricePerNightMinor:
          qualifying.get(hotel._id.toString())?.cheapestPriceMinor ?? 0,
        currency: qualifying.get(hotel._id.toString())?.currency ?? '',
      })),
      page,
      limit,
      total,
    };
  }

  // HTL-11: the searched cities, each with its country. An unknown city or country is a 400.
  private async resolveSearchCities(
    criteria: Pick<HotelSearchCriteria, 'cityId' | 'countryCode'>,
  ): Promise<Map<string, string>> {
    if (criteria.cityId !== undefined) {
      const city = await this.referenceDataService.findCityById(
        criteria.cityId,
      );
      if (!city) throw validationFailed('cityId', 'Unknown city');
      return new Map([[city.id, city.countryCode]]);
    }
    const countryCode = criteria.countryCode ?? '';
    const known = await this.referenceDataService.findExistingCountryIds([
      countryCode,
    ]);
    if (!known.has(countryCode)) {
      throw validationFailed('countryCode', 'Unknown country');
    }
    const cityIds =
      await this.referenceDataService.findCityIdsByCountry(countryCode);
    return new Map(cityIds.map((id) => [id, countryCode]));
  }

  // ==========================================
  // HTL-16 / HTL-18: holding rooms for a reservation
  // ==========================================

  // An active hotel's id, name and time zone; null for an unknown, malformed or inactive one
  // (ACC-15: a deactivated provider cannot be booked).
  // PAY-02: with its policies (HTL-09 times, HTL-10 cancellation tiers, house rules), which the
  // reservation snapshots at the hold.
  async findHotelForBooking(id: string): Promise<HotelForBooking | null> {
    if (!isValidObjectId(id)) return null;
    const hotel = await this.hotelModel
      .findOne({ _id: id, isActive: true })
      .select({
        name: 1,
        timeZone: 1,
        checkInTime: 1,
        checkOutTime: 1,
        houseRules: 1,
        cancellationPolicy: 1,
      })
      .lean<{
        _id: Types.ObjectId;
        name: string;
        timeZone: string;
        checkInTime: string;
        checkOutTime: string;
        houseRules?: string | null;
        cancellationPolicy?: CancellationPolicy | null;
      }>()
      .exec();
    return hotel
      ? {
          id: hotel._id,
          name: hotel.name,
          timeZone: hotel.timeZone,
          checkInTime: hotel.checkInTime,
          checkOutTime: hotel.checkOutTime,
          houseRules: hotel.houseRules ?? null,
          cancellationPolicy: hotel.cancellationPolicy
            ? toCancellationPolicyResponse(hotel.cancellationPolicy)
            : null,
        }
      : null;
  }

  // The requested rooms of the hotel, read in the reservation's transaction. bookable: ACTIVE
  // and not deleted (HTL-06). Rooms of other hotels, or unknown ids, are not returned.
  async findRoomsForBooking(
    hotelId: Types.ObjectId,
    roomIds: Types.ObjectId[],
    session: ClientSession,
  ): Promise<RoomForBooking[]> {
    const rooms = await this.roomModel
      .find({ _id: { $in: roomIds }, hotelId })
      .session(session)
      .lean<StoredRoom[]>()
      .exec();
    return rooms.map((room) => ({
      id: room._id,
      hotelId: room.hotelId,
      roomNumber: room.roomNumber,
      roomType: room.roomType,
      maxOccupancy: room.maxOccupancy,
      basePriceMinor: room.basePriceMinor,
      currency: room.currency,
      bookable: room.status === RoomStatus.ACTIVE && !room.deletedAt,
    }));
  }

  // HTL-18: holds the nights of each room for the reservation, inside its transaction: only
  // AVAILABLE nights change (to HELD, with the reservation id, the hold end and the price it was
  // booked at). Returns how many nights were held; the caller rejects the whole request unless
  // that is every night of every room, which aborts the transaction so nothing stays held.
  async holdRoomNights(
    rooms: { roomId: Types.ObjectId; priceMinor: number }[],
    nights: string[],
    bookingId: Types.ObjectId,
    heldUntil: Date,
    session: ClientSession,
  ): Promise<number> {
    let held = 0;
    for (const room of rooms) {
      const result = await this.availabilityModel
        .updateMany(
          {
            roomId: room.roomId,
            localDate: { $in: nights },
            status: AvailabilityStatus.AVAILABLE,
          },
          {
            $set: {
              status: AvailabilityStatus.HELD,
              bookingId,
              heldUntil,
              priceMinor: room.priceMinor,
            },
          },
          { session },
        )
        .exec();
      held += result.modifiedCount;
    }
    return held;
  }

  // HTL-18: "the rooms are released": the reservation's HELD nights become AVAILABLE again.
  // Only its own nights (bookingId), inside the caller's transaction.
  async releaseHeldNights(
    bookingId: Types.ObjectId,
    session: ClientSession,
  ): Promise<number> {
    const result = await this.availabilityModel
      .updateMany(
        { bookingId, status: AvailabilityStatus.HELD },
        {
          $set: {
            status: AvailabilityStatus.AVAILABLE,
            bookingId: null,
            heldUntil: null,
          },
        },
        { session },
      )
      .exec();
    return result.modifiedCount;
  }

  // HTL-21: "all its rooms are released for those dates": the reservation's BOOKED nights become
  // AVAILABLE again, inside the cancellation transaction. A cancellation always happens before
  // check-in, so every night is still ahead. Returns how many changed.
  async releaseBookedNights(
    bookingId: Types.ObjectId,
    session: ClientSession,
  ): Promise<number> {
    const result = await this.availabilityModel
      .updateMany(
        { bookingId, status: AvailabilityStatus.BOOKED },
        {
          $set: {
            status: AvailabilityStatus.AVAILABLE,
            bookingId: null,
            heldUntil: null,
          },
        },
        { session },
      )
      .exec();
    return result.modifiedCount;
  }

  // HTL-17: "set the reservation (all its rooms) to Confirmed": the reservation's HELD nights
  // become BOOKED, inside the confirmation transaction. Returns how many changed; the caller
  // aborts unless that is every night of every room.
  async bookHeldNights(
    bookingId: Types.ObjectId,
    session: ClientSession,
  ): Promise<number> {
    const result = await this.availabilityModel
      .updateMany(
        { bookingId, status: AvailabilityStatus.HELD },
        { $set: { status: AvailabilityStatus.BOOKED, heldUntil: null } },
        { session },
      )
      .exec();
    return result.modifiedCount;
  }

  // HTL-18: the reservations whose hold has ended but still holds some of these nights (the
  // sweep has not run yet). The new reservation expires them first, so they do not block it.
  async findEndedHoldBookingIds(
    roomIds: Types.ObjectId[],
    nights: string[],
    now: Date,
  ): Promise<Types.ObjectId[]> {
    const ids = await this.availabilityModel
      .distinct('bookingId', {
        roomId: { $in: roomIds },
        localDate: { $in: nights },
        status: AvailabilityStatus.HELD,
        heldUntil: { $lte: now },
      })
      .exec();
    return (ids as (Types.ObjectId | null)[]).filter(
      (id): id is Types.ObjectId => id !== null,
    );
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

  // BON-02: summaries of the active hotels among `ids`, by id. Unknown, malformed and
  // deactivated ids are left out.
  async findActiveSummariesByIds(
    ids: string[],
  ): Promise<Map<string, HotelSummary>> {
    const validIds = [...new Set(ids)].filter((id) => isValidObjectId(id));
    if (validIds.length === 0) return new Map();

    const hotels = await this.hotelModel
      .find({ _id: { $in: validIds }, isActive: true })
      .select({
        name: 1,
        address: 1,
        cityId: 1,
        starRating: 1,
        images: 1,
        avgRating: 1,
        reviewCount: 1,
      })
      .lean<
        {
          _id: Types.ObjectId;
          name: string;
          address: string;
          cityId: string;
          starRating?: number;
          images?: Image[];
          avgRating: number;
          reviewCount: number;
        }[]
      >()
      .exec();
    return new Map(
      hotels.map((hotel) => [
        hotel._id.toString(),
        {
          id: hotel._id.toString(),
          name: hotel.name,
          address: hotel.address,
          cityId: hotel.cityId,
          starRating: hotel.starRating,
          image: hotel.images?.[0] ? toImageResponse(hotel.images[0]) : null,
          avgRating: hotel.avgRating,
          reviewCount: hotel.reviewCount,
        },
      ]),
    );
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

  // BON-01: summaries of all active hotels, for admin analytics overview.
  async findAllSummaries(): Promise<{ id: string; name: string }[]> {
    const hotels = await this.hotelModel
      .find({ isActive: true })
      .select({ name: 1 })
      .lean<{ _id: Types.ObjectId; name: string }[]>()
      .exec();
    return hotels.map((h) => ({ id: h._id.toString(), name: h.name }));
  }

  // ACC-15: every hotel, active or not, for the admin providers list.
  async findAllForAdmin(): Promise<
    { id: string; name: string; isActive: boolean; createdAt: Date | null }[]
  > {
    const hotels = await this.hotelModel
      .find()
      .select({ name: 1, isActive: 1, createdAt: 1 })
      .lean<
        {
          _id: Types.ObjectId;
          name: string;
          isActive: boolean;
          createdAt?: Date;
        }[]
      >()
      .exec();
    return hotels.map((h) => ({
      id: h._id.toString(),
      name: h.name,
      isActive: h.isActive,
      createdAt: h.createdAt ?? null,
    }));
  }

  // ACC-15: an admin deactivates (active = false) or reactivates the hotel. One
  // conditional update on the expected current state, so of two requests at once only one
  // changes it; the other gets INVALID_STATE. `session`: the caller's transaction (GEN-07:
  // with its audit entry).
  async setHotelActive(
    id: string,
    active: boolean,
    session?: import('mongoose').ClientSession,
  ): Promise<
    | { outcome: 'CHANGED'; name: string }
    | { outcome: 'NOT_FOUND' }
    | { outcome: 'INVALID_STATE' }
  > {
    if (!isValidObjectId(id)) return { outcome: 'NOT_FOUND' };
    const current = await this.hotelModel
      .findById(id)
      .select({ name: 1, isActive: 1 })
      .session(session ?? null)
      .lean<{ name: string; isActive: boolean }>()
      .exec();
    if (!current) return { outcome: 'NOT_FOUND' };
    if (current.isActive === active) return { outcome: 'INVALID_STATE' };

    const result = await this.hotelModel
      .updateOne(
        { _id: id, isActive: !active },
        { $set: { isActive: active } },
        { session },
      )
      .exec();
    return result.matchedCount === 1
      ? { outcome: 'CHANGED', name: current.name }
      : { outcome: 'INVALID_STATE' };
  }

  // ACC-13: inside the moderator-creation transaction, claims an active hotel with a real
  // write (updatedAt changes), so a concurrent deactivation (ACC-15, also a write) conflicts
  // with it and one of the two transactions is retried, seeing the other's result. A read,
  // or an update that changes nothing, would not conflict. Returns whether it matched.
  async claimActiveHotel(
    id: string,
    session: import('mongoose').ClientSession,
  ): Promise<boolean> {
    if (!isValidObjectId(id)) return false;
    const result = await this.hotelModel
      .updateOne(
        { _id: id, isActive: true },
        { $set: { updatedAt: new Date() } },
        { session },
      )
      .exec();
    return result.matchedCount === 1;
  }

  // ==========================================
  // GEN-07: audit entries
  // ==========================================

  // Registered by the administration module (ProviderAuditRegistrar), which imports this
  // module and so cannot be imported here. Without it (e.g. unit tests) nothing is audited
  // and every write runs exactly as before.
  private auditRecorder: AuditRecorder | null = null;

  onAudit(recorder: AuditRecorder): void {
    this.auditRecorder = recorder;
  }

  // GEN-07: the new hotel and its PROVIDER_CREATED entry, in one transaction.
  private insertHotelAudited(
    fields: Partial<Hotel>,
    recorder: AuditRecorder,
    actor: AuditActor | undefined,
  ): Promise<HotelDocument> {
    return withTransaction(this.connection, async (session) => {
      const [hotel] = await this.hotelModel.create([fields], { session });
      await recorder(
        {
          actorUserId: actor?.id ?? null,
          actorRole: actor ? 'ADMIN' : 'SYSTEM',
          action: 'PROVIDER_CREATED',
          targetType: ProviderType.HOTEL,
          targetId: hotel._id,
          metadata: { name: hotel.name, cityId: hotel.cityId },
          ip: actor?.ip ?? null,
        },
        session,
      );
      return hotel;
    });
  }
}
