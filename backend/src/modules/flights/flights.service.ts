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
import {
  ImageFields,
  ImageUploadService,
  UploadedImageFile,
} from '../../common/media/image-upload.service';
import { StorageService } from '../../common/media/storage.service';
import { getBookingCurrency } from '../../config/business.constants';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { ProviderType } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { CreateAirlineDto } from './dto/create-airline.dto';
import { CreateCabinDto } from './dto/create-cabin.dto';
import { CreateFlightDto } from './dto/create-flight.dto';
import { UpdateAirlineDto } from './dto/update-airline.dto';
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

const airlineCodeExists = (code: string) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'AIRLINE_CODE_EXISTS',
    message: `An airline with code "${code}" already exists`,
  });

const onlyAdminCanCreate = () =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'FORBIDDEN',
    message: 'Only administrators can create airline profiles',
  });

const moderatorForbidden = (
  message = 'You can only manage the airline assigned to you',
) =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'FORBIDDEN',
    message,
  });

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
    private readonly imageUploadService: ImageUploadService,
    @Optional()
    @Inject(FLIGHT_BOOKING_NOTIFIER)
    private readonly bookingNotifier?: FlightBookingNotifier,
  ) {}

  // ==========================================
  // FLT-01: Airline Profile Management
  // ==========================================

  async createAirline(
    dto: CreateAirlineDto,
    logoFile?: UploadedImageFile,
    callerRole?: Role,
  ): Promise<AirlineDocument> {
    if (callerRole !== undefined && callerRole !== Role.ADMIN) {
      throw onlyAdminCanCreate();
    }

    const normalizedCode = dto.code.trim().toUpperCase();
    const existing = await this.airlineModel
      .findOne({ code: normalizedCode })
      .exec();
    if (existing) {
      throw airlineCodeExists(normalizedCode);
    }

    let logo: ImageFields | null = null;
    if (logoFile) {
      logo = await this.imageUploadService.processUpload(logoFile, 0, 1);
    }

    return this.airlineModel.create({
      name: dto.name.trim(),
      code: normalizedCode,
      description: dto.description?.trim(),
      logo: logo ?? null,
      isActive: true,
    });
  }

  async findAirlineById(id: string): Promise<AirlineDocument> {
    if (!isValidObjectId(id)) {
      throw airlineNotFound();
    }

    const airline = await this.airlineModel
      .findOne({ _id: id, isActive: true })
      .exec();

    if (!airline) {
      throw airlineNotFound();
    }

    return airline;
  }

  async updateAirline(
    id: string,
    moderatorUserId: string,
    dto: UpdateAirlineDto,
    logoFile?: UploadedImageFile,
    callerRole?: Role,
  ): Promise<AirlineDocument> {
    if (callerRole !== undefined && callerRole !== Role.AIRLINE_MODERATOR) {
      throw moderatorForbidden();
    }

    if (!isValidObjectId(id)) {
      throw airlineNotFound();
    }

    const assignedAirlineId = await this.usersService.findAssignedProviderId(
      moderatorUserId,
      ProviderType.AIRLINE,
    );

    if (!assignedAirlineId || assignedAirlineId !== id) {
      throw moderatorForbidden();
    }

    const airline = await this.airlineModel
      .findOne({ _id: id, isActive: true })
      .exec();

    if (!airline) {
      throw airlineNotFound();
    }

    const updateSet: Record<string, unknown> = {};

    if (dto.name !== undefined) {
      updateSet.name = dto.name.trim();
    }

    if (dto.code !== undefined) {
      const normalizedCode = dto.code.trim().toUpperCase();
      const conflict = await this.airlineModel
        .findOne({ _id: { $ne: id }, code: normalizedCode })
        .exec();
      if (conflict) {
        throw airlineCodeExists(normalizedCode);
      }
      updateSet.code = normalizedCode;
    }

    if (dto.description !== undefined) {
      updateSet.description = dto.description.trim();
    }

    if (logoFile) {
      const newLogo = await this.imageUploadService.processUpload(
        logoFile,
        0,
        1,
      );
      if (airline.logo?.storageKey) {
        await this.storageService.delete(airline.logo.storageKey);
      }
      updateSet.logo = newLogo;
    }

    if (Object.keys(updateSet).length === 0) {
      return airline;
    }

    const updated = await this.airlineModel
      .findOneAndUpdate(
        { _id: id, isActive: true },
        { $set: updateSet },
        { returnDocument: 'after', runValidators: true },
      )
      .exec();

    if (!updated) {
      throw airlineNotFound();
    }

    return updated;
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
   * FLT-03, FLT-30: Retrieve flight by ID with lazy DEPARTED status synchronization.
   */
  async findFlightById(id: string): Promise<FlightDocument> {
    if (!isValidObjectId(id)) {
      throw flightNotFound();
    }

    const flight = await this.flightModel.findById(id).exec();
    if (!flight) {
      throw flightNotFound();
    }

    if (
      flight.status === FlightStatus.SCHEDULED &&
      flight.departureUtc.getTime() <= Date.now()
    ) {
      flight.status = FlightStatus.DEPARTED;
      await flight.save();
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

    this.assertFlightIsEditable(flight);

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
    dto: {
      capacity?: number;
      priceMinor?: number;
      freeBagCount?: number;
      maxWeightKgPerBag?: number;
    },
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

    this.assertFlightIsEditable(flight);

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

    this.assertFlightIsEditable(flight);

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

  private assertFlightIsEditable(flight: FlightDocument): void {
    if (flight.departureUtc.getTime() <= Date.now()) {
      if (flight.status === FlightStatus.SCHEDULED) {
        flight.status = FlightStatus.DEPARTED;
        void flight.save();
      }
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: 'FLIGHT_DEPARTED',
        message: 'Cannot edit a departed flight',
      });
    }

    if (flight.status !== FlightStatus.SCHEDULED) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: 'FLIGHT_NOT_EDITABLE',
        message: `Flight cannot be edited because its status is ${flight.status}`,
      });
    }
  }
}
