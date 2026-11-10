import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, isValidObjectId } from 'mongoose';

import { Role } from '../../common/enums/shared.enums';
import { detectImageType } from '../../common/media/detect-image-type';
import {
  imageTooLarge,
  unsupportedImageType,
} from '../../common/media/media.errors';
import { StorageService } from '../../common/media/storage.service';
import { Image, ImageMimeType } from '../../common/schemas/image.schema';
import {
  MAX_IMAGE_BYTES,
  getBookingCurrency,
} from '../../config/business.constants';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { ProviderType } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { CreateAirlineDto } from './dto/create-airline.dto';
import { CreateCabinDto } from './dto/create-cabin.dto';
import { CreateFlightDto } from './dto/create-flight.dto';
import { UpdateAirlineDto } from './dto/update-airline.dto';
import { UpdateCabinDto } from './dto/update-cabin.dto';
import { UpdateFlightDto } from './dto/update-flight.dto';
import { FlightStatus } from './flights.enums';
import { Airline, AirlineDocument } from './schemas/airline.schema';
import { CabinInventory, Flight, FlightDocument } from './schemas/flight.schema';
import { extractLocalDate, localDateTimeToUtc } from './utils/flight-time.util';

export const FLIGHT_BOOKING_NOTIFIER = 'FLIGHT_BOOKING_NOTIFIER';

export interface FlightScheduleChangeNotification {
  flightId: string;
  flightNumber: string;
  previousDepartureUtc: Date;
  newDepartureUtc: Date;
  previousArrivalUtc: Date;
  newArrivalUtc: Date;
}

export interface FlightBookingNotifier {
  notifyScheduleChange(
    change: FlightScheduleChangeNotification,
  ): Promise<void> | void;
}

// The only part of an uploaded file this service reads; a Multer file is assignable to it.
export interface AirlineLogoFile {
  buffer: Buffer;
}

export interface AirlineLogoResponse {
  id: string;
  url: string;
  mimeType: ImageMimeType;
  sizeBytes: number;
  uploadedAt: Date;
}

// FLT-01: the airline profile (name, code, logo). Policies belong to FLT-04/08/09.
export interface AirlineResponse {
  id: string;
  name: string;
  code: string;
  description: string | null;
  logo: AirlineLogoResponse | null;
  createdAt: Date;
  updatedAt: Date;
}

// GEN-08: the logo arrives in the "logo" form field; errors name that field.
export const LOGO_FIELD = 'logo';
const MONGO_DUPLICATE_KEY = 11000;

const airlineNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Airline not found',
  });

const flightNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Flight not found',
  });

const cabinNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Cabin not found on this flight',
  });

const airlineCodeTaken = (code: string) => {
  const message = `The airline code "${code}" is already used by another airline`;
  return new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'AIRLINE_CODE_TAKEN',
    message,
    details: { code: [message] },
  });
};

const airlineLogoChanged = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'AIRLINE_LOGO_CHANGED',
    message: "The airline's logo changed during this request; please try again",
  });

const notAssignedAirline = () =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'FORBIDDEN',
    message: 'You can only manage the airline assigned to you',
  });

const moderatorForbidden = (
  message = 'You can only manage the airline assigned to you',
) =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'FORBIDDEN',
    message,
  });

// FLT-30: only a Scheduled flight can be changed.
const flightNotEditable = (status: FlightStatus) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'INVALID_STATE_TRANSITION',
    message:
      status === FlightStatus.DEPARTED
        ? 'This flight has departed and can no longer be edited'
        : `Only Scheduled flights can be edited; this flight is ${status}`,
  });

const nothingToChange = () =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    details: { body: ['At least one field to change is required'] },
  });

const isDuplicateKey = (error: unknown): boolean =>
  (error as { code?: number })?.code === MONGO_DUPLICATE_KEY;

const toLogoResponse = (logo: Image): AirlineLogoResponse => ({
  id: logo._id.toString(),
  url: logo.url,
  mimeType: logo.mimeType,
  sizeBytes: logo.sizeBytes,
  uploadedAt: logo.uploadedAt,
});

const toAirlineResponse = (airline: AirlineDocument): AirlineResponse => {
  const { createdAt, updatedAt } = airline as AirlineDocument & {
    createdAt: Date;
    updatedAt: Date;
  };
  return {
    id: airline._id.toString(),
    name: airline.name,
    code: airline.code,
    description: airline.description ?? null,
    logo: airline.logo ? toLogoResponse(airline.logo) : null,
    createdAt,
    updatedAt,
  };
};

@Injectable()
export class FlightsService {
  private readonly logger = new Logger(FlightsService.name);

  constructor(
    @InjectModel(Airline.name)
    private readonly airlineModel: Model<AirlineDocument>,
    @InjectModel(Flight.name)
    private readonly flightModel: Model<FlightDocument>,
    private readonly referenceDataService: ReferenceDataService,
    private readonly usersService: UsersService,
    private readonly storageService: StorageService,
    @Optional()
    @Inject(FLIGHT_BOOKING_NOTIFIER)
    private readonly bookingNotifier?: FlightBookingNotifier,
  ) {}

  // ==========================================
  // FLT-01: Airline Profile Management
  // ==========================================

  // FLT-01: an admin creates an airline profile (the route guard admits admins only).
  // The code is unique; the unique index settles two simultaneous requests.
  async createAirline(
    dto: CreateAirlineDto,
    logoFile?: AirlineLogoFile,
  ): Promise<AirlineResponse> {
    await this.assertCodeFree(dto.code);
    const logo = logoFile ? await this.storeLogo(logoFile) : null;

    try {
      const airline = await this.airlineModel.create({
        name: dto.name,
        code: dto.code,
        description: dto.description,
        logo,
      });
      return toAirlineResponse(airline);
    } catch (error) {
      if (logo) await this.deleteStoredFile(logo.storageKey);
      if (isDuplicateKey(error)) throw airlineCodeTaken(dto.code);
      throw error;
    }
  }

  // FLT-01: the public airline profile; inactive or unknown airlines are 404.
  async findAirlineById(id: string): Promise<AirlineResponse> {
    if (!isValidObjectId(id)) throw airlineNotFound();

    const airline = await this.airlineModel
      .findOne({ _id: id, isActive: true })
      .exec();
    if (!airline) throw airlineNotFound();
    return toAirlineResponse(airline);
  }

  // FLT-01: the moderator assigned to this airline edits its name, code, description or logo.
  // A new logo is stored first; the old file is deleted only once the update has succeeded,
  // and the new file is deleted if the update fails.
  async updateAirline(
    id: string,
    moderatorUserId: string,
    dto: UpdateAirlineDto,
    logoFile?: AirlineLogoFile,
  ): Promise<AirlineResponse> {
    const changes: Partial<Pick<Airline, 'name' | 'code' | 'description'>> = {};
    if (dto.name !== undefined) changes.name = dto.name;
    if (dto.code !== undefined) changes.code = dto.code;
    if (dto.description !== undefined) changes.description = dto.description;
    if (Object.keys(changes).length === 0 && !logoFile) throw nothingToChange();

    if (!isValidObjectId(id)) throw airlineNotFound();
    const assignedAirlineId = await this.usersService.findAssignedProviderId(
      moderatorUserId,
      ProviderType.AIRLINE,
    );
    if (assignedAirlineId !== id) throw notAssignedAirline();

    const airline = await this.airlineModel
      .findOne({ _id: id, isActive: true })
      .select({ logo: 1 })
      .exec();
    if (!airline) throw airlineNotFound();
    if (changes.code !== undefined) {
      await this.assertCodeFree(changes.code, airline._id);
    }

    const logo = logoFile ? await this.storeLogo(logoFile) : null;
    const sameLogo = logo ? { 'logo._id': airline.logo?._id ?? null } : {};
    let updated: AirlineDocument | null;
    try {
      updated = await this.airlineModel
        .findOneAndUpdate(
          { _id: id, isActive: true, ...sameLogo },
          { $set: { ...changes, ...(logo && { logo }) } },
          { returnDocument: 'after', runValidators: true },
        )
        .exec();
    } catch (error) {
      if (logo) await this.deleteStoredFile(logo.storageKey);
      if (isDuplicateKey(error)) throw airlineCodeTaken(changes.code ?? '');
      throw error;
    }
    if (!updated) {
      if (logo) await this.deleteStoredFile(logo.storageKey);
      const stillActive = logo
        ? await this.airlineModel.exists({ _id: id, isActive: true }).exec()
        : null;
      throw stillActive ? airlineLogoChanged() : airlineNotFound();
    }

    if (logo && airline.logo) {
      await this.deleteStoredFile(airline.logo.storageKey);
    }
    return toAirlineResponse(updated);
  }

  // ==========================================
  // FLT-03, FLT-30: Flight Creation & Lookup
  // ==========================================

  /**
   * FLT-03: Create a new flight.
   * Enforces role authorization (assigned airline moderator or admin), airport lookups via FLT-02,
   * local-to-UTC conversion, departure time in the future, arrival after departure, and same-day duplicate check.
   */
  async createFlight(
    dto: CreateFlightDto,
    userId: string,
    userRole?: Role,
  ): Promise<FlightDocument> {
    const airlineId = await this.resolveTargetAirlineId(
      dto.airlineId,
      userId,
      userRole,
    );

    const airline = await this.airlineModel
      .findOne({ _id: airlineId, isActive: true })
      .exec();
    if (!airline) {
      throw new NotFoundException({
        statusCode: HttpStatus.NOT_FOUND,
        code: 'AIRLINE_NOT_FOUND',
        message: 'Airline not found or inactive',
      });
    }

    const originCode = dto.originAirportId.trim().toUpperCase();
    const destCode = dto.destinationAirportId.trim().toUpperCase();

    if (originCode === destCode) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'originAirportId and destinationAirportId must differ',
      });
    }

    const originAirport =
      await this.referenceDataService.findAirportById(originCode);
    const destAirport =
      await this.referenceDataService.findAirportById(destCode);

    const departureUtc = localDateTimeToUtc(
      dto.departureLocal,
      originAirport.timeZone,
    );
    const arrivalUtc = localDateTimeToUtc(
      dto.arrivalLocal,
      destAirport.timeZone,
    );
    const departureLocalDate = extractLocalDate(dto.departureLocal);

    const now = new Date();
    if (departureUtc.getTime() <= now.getTime()) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Departure time must be in the future',
      });
    }

    if (arrivalUtc.getTime() <= departureUtc.getTime()) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Arrival time must be after departure time (compared in UTC)',
      });
    }

    const flightNumber = dto.flightNumber.trim().toUpperCase();
    const existing = await this.flightModel
      .findOne({
        airlineId: new Types.ObjectId(airlineId),
        flightNumber,
        departureLocalDate,
      })
      .exec();

    if (existing) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: 'FLIGHT_NUMBER_EXISTS',
        message: `Flight ${flightNumber} already departs on ${departureLocalDate} for this airline`,
      });
    }

    return this.flightModel.create({
      airlineId: new Types.ObjectId(airlineId),
      flightNumber,
      originAirportId: originCode,
      destinationAirportId: destCode,
      departureLocal: dto.departureLocal.trim(),
      arrivalLocal: dto.arrivalLocal.trim(),
      departureLocalDate,
      departureUtc,
      arrivalUtc,
      status: FlightStatus.SCHEDULED,
      cabins: [],
      lastScheduleChangeAt: null,
      cancelledAt: null,
      cancellationReason: null,
    });
  }

  /**
   * FLT-03, FLT-30: Retrieve flight by ID. A Scheduled flight whose departure time has passed is
   * Departed: the status is recorded with one conditional update (never a full-document save),
   * so a concurrent change to the flight cannot be overwritten.
   */
  async findFlightById(id: string): Promise<FlightDocument> {
    if (!isValidObjectId(id)) {
      throw flightNotFound();
    }

    const now = new Date();
    const departed = await this.flightModel
      .findOneAndUpdate(
        { _id: id, status: FlightStatus.SCHEDULED, departureUtc: { $lte: now } },
        { $set: { status: FlightStatus.DEPARTED } },
        { returnDocument: 'after' },
      )
      .exec();
    if (departed) return departed;

    const flight = await this.flightModel.findById(id).exec();
    if (!flight) {
      throw flightNotFound();
    }
    return flight;
  }

  // ==========================================
  // FLT-04: Cabin Inventory Addition
  // ==========================================

  /**
   * FLT-04: Add a cabin category to an existing flight.
   * Enforces single cabin per category, positive capacity & price, non-departed check, and ownership.
   */
  async addCabin(
    flightId: string,
    dto: CreateCabinDto,
    userId: string,
    userRole?: Role,
  ): Promise<FlightDocument> {
    const flight = await this.findAndVerifyFlightOwnership(
      flightId,
      userId,
      userRole,
    );

    await this.assertFlightIsEditable(flight);

    const duplicateCabin = flight.cabins.find(
      (c) => c.cabinClass === dto.cabinClass,
    );
    if (duplicateCabin) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: 'CABIN_CLASS_EXISTS',
        message: `Cabin class ${dto.cabinClass} already exists on this flight`,
      });
    }

    const currency = getBookingCurrency();
    const priceMinor = dto.priceMinor;
    const fares = {
      adultMinor: priceMinor,
      childMinor: priceMinor,
      infantMinor: Math.floor(priceMinor * 0.1),
    };

    const newCabin: Partial<CabinInventory> = {
      _id: new Types.ObjectId(),
      cabinClass: dto.cabinClass,
      capacity: dto.capacity,
      seatsAvailable: dto.capacity,
      heldCount: 0,
      confirmedCount: 0,
      priceMinor,
      fares: fares as any,
      currency,
      freeBagCount: dto.freeBagCount ?? 0,
      maxWeightKgPerBag: dto.maxWeightKgPerBag ?? 23,
    };

    flight.cabins.push(newCabin as CabinInventory);
    return flight.save();
  }

  // ==========================================
  // FLT-04, FLT-05: Cabin Inventory Update
  // ==========================================

  /**
   * FLT-04, FLT-05: Edit a specific cabin's seat capacity or pricing.
   * Concurrency-safe: capacity cannot be reduced below heldCount + confirmedCount.
   */
  async updateCabin(
    flightId: string,
    cabinId: string,
    dto: UpdateCabinDto,
    userId: string,
    userRole?: Role,
  ): Promise<FlightDocument> {
    if (!isValidObjectId(cabinId)) {
      throw cabinNotFound();
    }

    const flight = await this.findAndVerifyFlightOwnership(
      flightId,
      userId,
      userRole,
    );

    await this.assertFlightIsEditable(flight);

    const cabin = flight.cabins.find((c) => c._id.toString() === cabinId);
    if (!cabin) {
      throw cabinNotFound();
    }

    if (dto.capacity !== undefined) {
      const activeBookings = cabin.heldCount + cabin.confirmedCount;
      if (dto.capacity < activeBookings) {
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          code: 'INSUFFICIENT_INVENTORY',
          message: `Cannot reduce cabin capacity to ${dto.capacity}; ${activeBookings} seats are currently held or confirmed`,
        });
      }
      cabin.capacity = dto.capacity;
      cabin.seatsAvailable = dto.capacity - activeBookings;
    }

    if (dto.priceMinor !== undefined) {
      cabin.priceMinor = dto.priceMinor;
      cabin.fares.adultMinor = dto.priceMinor;
      cabin.fares.childMinor = dto.priceMinor;
      cabin.fares.infantMinor = Math.floor(dto.priceMinor * 0.1);
    }

    if (dto.freeBagCount !== undefined) {
      cabin.freeBagCount = dto.freeBagCount;
    }

    if (dto.maxWeightKgPerBag !== undefined) {
      cabin.maxWeightKgPerBag = dto.maxWeightKgPerBag;
    }

    return flight.save();
  }

  // ==========================================
  // FLT-05, FLT-30: Flight Update & Schedule Change
  // ==========================================

  /**
   * FLT-05: Update flight schedule, flight number, airports, and optional cabin details.
   * Enforces:
   * - Cannot edit if DEPARTED or CANCELLED (FLT-30).
   * - Airports cannot change if any booking exists on the flight.
   * - Triggers optional schedule change notification hook for passengers with confirmed bookings.
   */
  async updateFlight(
    flightId: string,
    dto: UpdateFlightDto,
    userId: string,
    userRole?: Role,
  ): Promise<FlightDocument> {
    const flight = await this.findAndVerifyFlightOwnership(
      flightId,
      userId,
      userRole,
    );

    await this.assertFlightIsEditable(flight);

    const originChanging =
      dto.originAirportId &&
      dto.originAirportId.trim().toUpperCase() !== flight.originAirportId;
    const destChanging =
      dto.destinationAirportId &&
      dto.destinationAirportId.trim().toUpperCase() !==
        flight.destinationAirportId;

    if (originChanging || destChanging) {
      const totalBookings = flight.cabins.reduce(
        (sum, c) => sum + c.heldCount + c.confirmedCount,
        0,
      );
      if (totalBookings > 0) {
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          code: 'FLIGHT_HAS_BOOKINGS',
          message:
            'Airports cannot be changed once the flight has existing holds or bookings',
        });
      }
    }

    const needsScheduleRecompute =
      dto.departureLocal !== undefined ||
      dto.arrivalLocal !== undefined ||
      dto.originAirportId !== undefined ||
      dto.destinationAirportId !== undefined;

    const newOriginCode =
      dto.originAirportId?.trim().toUpperCase() ?? flight.originAirportId;
    const newDestCode =
      dto.destinationAirportId?.trim().toUpperCase() ??
      flight.destinationAirportId;
    const newDepLocal = dto.departureLocal?.trim() ?? flight.departureLocal;
    const newArrLocal = dto.arrivalLocal?.trim() ?? flight.arrivalLocal;
    const newFlightNumber =
      dto.flightNumber?.trim().toUpperCase() ?? flight.flightNumber;

    if (newOriginCode === newDestCode) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'originAirportId and destinationAirportId must differ',
      });
    }

    let newDepUtc = flight.departureUtc;
    let newArrUtc = flight.arrivalUtc;
    let newDepLocalDate = flight.departureLocalDate;

    if (needsScheduleRecompute) {
      const originAirport =
        await this.referenceDataService.findAirportById(newOriginCode);
      const destAirport =
        await this.referenceDataService.findAirportById(newDestCode);

      newDepUtc = localDateTimeToUtc(newDepLocal, originAirport.timeZone);
      newArrUtc = localDateTimeToUtc(newArrLocal, destAirport.timeZone);
      newDepLocalDate = extractLocalDate(newDepLocal);

      const now = new Date();
      if (newDepUtc.getTime() <= now.getTime()) {
        throw new BadRequestException({
          statusCode: HttpStatus.BAD_REQUEST,
          code: 'VALIDATION_FAILED',
          message: 'Departure time must be in the future',
        });
      }

      if (newArrUtc.getTime() <= newDepUtc.getTime()) {
        throw new BadRequestException({
          statusCode: HttpStatus.BAD_REQUEST,
          code: 'VALIDATION_FAILED',
          message:
            'Arrival time must be after departure time (compared in UTC)',
        });
      }
    }

    const duplicateKeyChanging =
      newFlightNumber !== flight.flightNumber ||
      newDepLocalDate !== flight.departureLocalDate;

    if (duplicateKeyChanging) {
      const conflict = await this.flightModel
        .findOne({
          _id: { $ne: flight._id },
          airlineId: flight.airlineId,
          flightNumber: newFlightNumber,
          departureLocalDate: newDepLocalDate,
        })
        .exec();

      if (conflict) {
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          code: 'FLIGHT_NUMBER_EXISTS',
          message: `Another flight with number ${newFlightNumber} already departs on ${newDepLocalDate} for this airline`,
        });
      }
    }

    const timesChanged =
      flight.departureUtc.getTime() !== newDepUtc.getTime() ||
      flight.arrivalUtc.getTime() !== newArrUtc.getTime();

    const oldDepUtc = flight.departureUtc;
    const oldArrUtc = flight.arrivalUtc;

    flight.originAirportId = newOriginCode;
    flight.destinationAirportId = newDestCode;
    flight.departureLocal = newDepLocal;
    flight.arrivalLocal = newArrLocal;
    flight.departureLocalDate = newDepLocalDate;
    flight.departureUtc = newDepUtc;
    flight.arrivalUtc = newArrUtc;
    flight.flightNumber = newFlightNumber;

    if (timesChanged) {
      flight.lastScheduleChangeAt = new Date();

      if (this.bookingNotifier) {
        try {
          await this.bookingNotifier.notifyScheduleChange({
            flightId: flight._id.toString(),
            flightNumber: flight.flightNumber,
            previousDepartureUtc: oldDepUtc,
            newDepartureUtc: flight.departureUtc,
            previousArrivalUtc: oldArrUtc,
            newArrivalUtc: flight.arrivalUtc,
          });
        } catch (err) {
          this.logger.error(
            `Failed to trigger schedule change notification: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }

    if (dto.cabins && dto.cabins.length > 0) {
      for (const cabinUpdate of dto.cabins) {
        const cabin = flight.cabins.find(
          (c) => c._id.toString() === cabinUpdate.cabinId,
        );
        if (!cabin) {
          throw new NotFoundException({
            statusCode: HttpStatus.NOT_FOUND,
            code: 'NOT_FOUND',
            message: `Cabin ${cabinUpdate.cabinId} not found on this flight`,
          });
        }

        if (cabinUpdate.capacity !== undefined) {
          const activeBookings = cabin.heldCount + cabin.confirmedCount;
          if (cabinUpdate.capacity < activeBookings) {
            throw new ConflictException({
              statusCode: HttpStatus.CONFLICT,
              code: 'INSUFFICIENT_INVENTORY',
              message: `Cannot reduce cabin capacity to ${cabinUpdate.capacity}; ${activeBookings} seats are currently held or confirmed`,
            });
          }
          cabin.capacity = cabinUpdate.capacity;
          cabin.seatsAvailable = cabinUpdate.capacity - activeBookings;
        }

        if (cabinUpdate.priceMinor !== undefined) {
          cabin.priceMinor = cabinUpdate.priceMinor;
          cabin.fares.adultMinor = cabinUpdate.priceMinor;
          cabin.fares.childMinor = cabinUpdate.priceMinor;
          cabin.fares.infantMinor = Math.floor(cabinUpdate.priceMinor * 0.1);
        }

        if (cabinUpdate.freeBagCount !== undefined) {
          cabin.freeBagCount = cabinUpdate.freeBagCount;
        }

        if (cabinUpdate.maxWeightKgPerBag !== undefined) {
          cabin.maxWeightKgPerBag = cabinUpdate.maxWeightKgPerBag;
        }
      }
    }

    return flight.save();
  }

  // ==========================================
  // FLT-30: Batch Departed Status Sync
  // ==========================================

  /**
   * FLT-30: Transitions all SCHEDULED flights with departureUtc <= now to DEPARTED.
   */
  async syncDepartedStatus(): Promise<{ modifiedCount: number }> {
    const result = await this.flightModel
      .updateMany(
        {
          status: FlightStatus.SCHEDULED,
          departureUtc: { $lte: new Date() },
        },
        {
          $set: { status: FlightStatus.DEPARTED },
        },
      )
      .exec();

    return { modifiedCount: result.modifiedCount };
  }

  // ==========================================
  // Helpers
  // ==========================================

  private async assertCodeFree(
    code: string,
    exceptAirlineId?: Types.ObjectId,
  ): Promise<void> {
    const taken = await this.airlineModel
      .exists({
        code,
        ...(exceptAirlineId && { _id: { $ne: exceptAirlineId } }),
      })
      .exec();
    if (taken) throw airlineCodeTaken(code);
  }

  private async storeLogo(file: AirlineLogoFile): Promise<Image> {
    if (file.buffer.length > MAX_IMAGE_BYTES) throw imageTooLarge();
    const mimeType = detectImageType(file.buffer);
    if (!mimeType) throw unsupportedImageType(LOGO_FIELD);

    const { url, storageKey } = await this.storageService.save(
      file.buffer,
      mimeType,
    );
    return {
      _id: new Types.ObjectId(),
      url,
      storageKey,
      mimeType,
      sizeBytes: file.buffer.length,
      uploadedAt: new Date(),
    };
  }

  private async deleteStoredFile(storageKey: string): Promise<void> {
    await Promise.allSettled([this.storageService.delete(storageKey)]);
  }

  private async resolveTargetAirlineId(
    dtoAirlineId: string | undefined,
    userId: string,
    userRole?: Role,
  ): Promise<string> {
    if (userRole === Role.AIRLINE_MODERATOR) {
      const assignedId = await this.usersService.findAssignedProviderId(
        userId,
        ProviderType.AIRLINE,
      );
      if (!assignedId) {
        throw moderatorForbidden('You are not assigned to any airline');
      }
      if (dtoAirlineId && dtoAirlineId !== assignedId) {
        throw moderatorForbidden(
          'You can only create flights for your assigned airline',
        );
      }
      return assignedId;
    }

    if (userRole === Role.ADMIN) {
      if (!dtoAirlineId) {
        throw new BadRequestException({
          statusCode: HttpStatus.BAD_REQUEST,
          code: 'VALIDATION_FAILED',
          message: 'airlineId is required for administrator flight creation',
        });
      }
      return dtoAirlineId;
    }

    throw moderatorForbidden('Only airline moderators can manage flights');
  }

  private async findAndVerifyFlightOwnership(
    flightId: string,
    userId: string,
    userRole?: Role,
  ): Promise<FlightDocument> {
    if (!isValidObjectId(flightId)) {
      throw flightNotFound();
    }

    const flight = await this.flightModel.findById(flightId).exec();
    if (!flight) {
      throw flightNotFound();
    }

    if (userRole === Role.AIRLINE_MODERATOR) {
      const assignedId = await this.usersService.findAssignedProviderId(
        userId,
        ProviderType.AIRLINE,
      );
      if (!assignedId || assignedId !== flight.airlineId.toString()) {
        throw moderatorForbidden(
          'You can only manage flights for your assigned airline',
        );
      }
    } else if (userRole !== Role.ADMIN) {
      throw moderatorForbidden('Only airline moderators can manage flights');
    }

    return flight;
  }

  // FLT-30: only Scheduled flights are editable; a flight past its departure time is Departed.
  // Its status is recorded with an awaited conditional update, never a fire-and-forget save.
  private async assertFlightIsEditable(flight: FlightDocument): Promise<void> {
    const now = new Date();
    if (
      flight.status === FlightStatus.SCHEDULED &&
      flight.departureUtc.getTime() <= now.getTime()
    ) {
      await this.flightModel
        .updateOne(
          { _id: flight._id, status: FlightStatus.SCHEDULED, departureUtc: { $lte: now } },
          { $set: { status: FlightStatus.DEPARTED } },
        )
        .exec();
      throw flightNotEditable(FlightStatus.DEPARTED);
    }

    if (flight.status !== FlightStatus.SCHEDULED) {
      throw flightNotEditable(flight.status);
    }
  }
}
