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

import { CabinClass } from '../../common/enums/shared.enums';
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
import {
  CabinInventory,
  Flight,
  FlightDocument,
} from './schemas/flight.schema';
import { UpdateBaggagePolicyDto } from './dto/update-baggage-policy.dto';
import { BaggagePolicy } from '../../common/schemas/baggage-policy.schema';
import { extractLocalDate, localDateTimeToUtc } from './utils/flight-time.util';
import { UpdateCancellationPolicyDto } from './dto/update-cancellation-policy.dto';
import { CancellationPolicy } from '../../common/schemas/cancellation-policy.schema';
import {
  AuditAction,
  AuditActorRole,
} from '../administration/administration.enums';
import { AuditService } from '../administration/audit.service';

const HOURS_PER_DAY = 24;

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

export interface BaggagePolicyResponse {
  priceMinor: number;
  maxExtraBagsPerPassenger: number;
  version: number;
  updatedAt: Date;
}

export interface CancellationPolicyResponse {
  cancellationTiers: { daysBeforeDeparture: number; refundPercent: number }[];
  cancellationPolicyVersion: number;
  updatedAt: Date;
}

export interface CancellationRefundCalculation {
  refundMinor: number;
  refundPercent: number;
}

export function calculateCancellationRefund(
  paidMinor: number,
  daysRemaining: number,
  policy?: CancellationPolicy | null,
): CancellationRefundCalculation {
  if (
    !policy ||
    policy.refundable === false ||
    !policy.tiers ||
    policy.tiers.length === 0 ||
    daysRemaining < 0 ||
    paidMinor <= 0
  ) {
    return { refundMinor: 0, refundPercent: 0 };
  }

  const eligibleTiers = policy.tiers
    .map((tier) => ({
      thresholdDays:
        (tier as { daysBeforeDeparture?: number }).daysBeforeDeparture ??
        tier.minHoursBefore / HOURS_PER_DAY,
      refundPercent: tier.refundPercent,
      flatFeeMinor: tier.flatFeeMinor ?? 0,
    }))
    .filter((tier) => tier.thresholdDays <= daysRemaining)
    .sort((a, b) => b.thresholdDays - a.thresholdDays);

  if (eligibleTiers.length === 0) {
    return { refundMinor: 0, refundPercent: 0 };
  }

  const chosenTier = eligibleTiers[0];
  const rawRefund =
    Math.floor((paidMinor * chosenTier.refundPercent) / 100) -
    chosenTier.flatFeeMinor;
  const refundMinor = Math.max(0, rawRefund);

  return {
    refundMinor,
    refundPercent: chosenTier.refundPercent,
  };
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

// GEN-02: a problem with one request field.
const fieldError = (field: string, message: string) =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    details: { [field]: [message] },
  });

// FLT-03: the airline already uses this flight number on that departure date.
const flightNumberTaken = (
  flightNumber: string,
  departureLocalDate: string,
) => {
  const message = `Flight ${flightNumber} already departs on ${departureLocalDate}`;
  return new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'FLIGHT_NUMBER_TAKEN',
    message,
    details: { flightNumber: [message] },
  });
};

// FLT-04: each cabin category at most once per flight.
const cabinClassTaken = (cabinClass: string) => {
  const message = `This flight already has a ${cabinClass} cabin`;
  return new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'CABIN_CLASS_TAKEN',
    message,
    details: { cabinClass: [message] },
  });
};

// FLT-05: airports cannot change once the flight has any booking.
const flightHasBookings = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'FLIGHT_HAS_BOOKINGS',
    message: 'The airports cannot be changed: this flight already has bookings',
  });

// FLT-05: seat counts cannot go below the seats already booked or held.
const seatsBelowBooked = (capacity: number, taken: number) => {
  const message = `The seat count cannot be ${capacity}: ${taken} seats are already booked or held`;
  return new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'INSUFFICIENT_INVENTORY',
    message,
    details: { capacity: [message] },
  });
};

// The flight changed between the checks and the write; nothing was saved.
const flightChangedMeanwhile = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'CONFLICT',
    message:
      'The flight changed while this request ran; nothing was saved, please try again',
  });

// FLT-12: adults and children pay the cabin fare, infants 10% of it (rounded down).
export const faresFor = (priceMinor: number) => ({
  adultMinor: priceMinor,
  childMinor: priceMinor,
  infantMinor: Math.floor(priceMinor * 0.1),
});

// A cabin holding at least one booked or held seat.
const BOOKED_CABIN = {
  $or: [{ heldCount: { $gt: 0 } }, { confirmedCount: { $gt: 0 } }],
};

const hasBookings = (flight: { cabins: CabinInventory[] }): boolean =>
  flight.cabins.some((cabin) => cabin.heldCount + cabin.confirmedCount > 0);

// FLT-30: only a Scheduled flight that has not departed yet can be written to.
const editableFilter = (id: Types.ObjectId) => ({
  _id: id,
  status: FlightStatus.SCHEDULED,
  departureUtc: { $gt: new Date() },
});

// FLT-05, evaluated at write time: the new seat count covers the seats booked or held now.
const capacityGuard = (cabinId: string, capacity: number) => ({
  $anyElementTrue: [
    {
      $map: {
        input: '$cabins',
        as: 'cabin',
        in: {
          $and: [
            { $eq: ['$$cabin._id', new Types.ObjectId(cabinId)] },
            {
              $gte: [
                capacity,
                { $add: ['$$cabin.heldCount', '$$cabin.confirmedCount'] },
              ],
            },
          ],
        },
      },
    },
  ],
});

// The cabins with each change applied; seatsAvailable is recomputed from the counters as they
// are at write time, so a hold placed in parallel is never lost.
const applyCabinChanges = (
  changes: { cabinId: string; capacity?: number; priceMinor?: number }[],
) => ({
  $map: {
    input: '$cabins',
    as: 'cabin',
    in: {
      $switch: {
        branches: changes.map((change) => ({
          case: { $eq: ['$$cabin._id', new Types.ObjectId(change.cabinId)] },
          // oxlint-disable-next-line unicorn/no-thenable -- MongoDB $switch branch syntax
          then: {
            $mergeObjects: [
              '$$cabin',
              {
                ...(change.capacity !== undefined && {
                  capacity: change.capacity,
                  seatsAvailable: {
                    $subtract: [
                      change.capacity,
                      { $add: ['$$cabin.heldCount', '$$cabin.confirmedCount'] },
                    ],
                  },
                }),
                ...(change.priceMinor !== undefined && {
                  priceMinor: change.priceMinor,
                  fares: faresFor(change.priceMinor),
                }),
              },
            ],
          },
        })),
        default: '$$cabin',
      },
    },
  },
});

// Values written by a pipeline update are wrapped so nothing is read as an expression.
const literals = (values: object) =>
  Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, { $literal: value }]),
  );

interface ResolvedSchedule {
  originAirportId: string;
  destinationAirportId: string;
  departureLocal: string;
  arrivalLocal: string;
  departureLocalDate: string;
  departureUtc: Date;
  arrivalUtc: Date;
}

// FLT-04: what a cabin category shows. The held and confirmed counters stay internal.
export interface FlightCabinResponse {
  id: string;
  cabinClass: CabinClass;
  capacity: number;
  seatsAvailable: number;
  priceMinor: number;
  fares: { adultMinor: number; childMinor: number; infantMinor: number };
  currency: string;
  freeBagCount: number;
  maxWeightKgPerBag: number;
}

// FLT-03 / FLT-30: a flight with its times in each airport's local time and in UTC.
export interface FlightResponse {
  id: string;
  airlineId: string;
  flightNumber: string;
  originAirportId: string;
  destinationAirportId: string;
  departureLocal: string;
  arrivalLocal: string;
  departureLocalDate: string;
  departureUtc: Date;
  arrivalUtc: Date;
  status: FlightStatus;
  cabins: FlightCabinResponse[];
  lastScheduleChangeAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

// FLT-30: a Scheduled flight past its departure time shows as Departed.
const effectiveStatus = (flight: {
  status: FlightStatus;
  departureUtc: Date;
}) =>
  flight.status === FlightStatus.SCHEDULED &&
  flight.departureUtc.getTime() <= Date.now()
    ? FlightStatus.DEPARTED
    : flight.status;

export const toFlightResponse = (flight: FlightDocument): FlightResponse => {
  const { createdAt, updatedAt } = flight as FlightDocument & {
    createdAt: Date;
    updatedAt: Date;
  };
  return {
    id: flight._id.toString(),
    airlineId: flight.airlineId.toString(),
    flightNumber: flight.flightNumber,
    originAirportId: flight.originAirportId,
    destinationAirportId: flight.destinationAirportId,
    departureLocal: flight.departureLocal,
    arrivalLocal: flight.arrivalLocal,
    departureLocalDate: flight.departureLocalDate,
    departureUtc: flight.departureUtc,
    arrivalUtc: flight.arrivalUtc,
    status: effectiveStatus(flight),
    cabins: flight.cabins.map((cabin) => ({
      id: cabin._id.toString(),
      cabinClass: cabin.cabinClass,
      capacity: cabin.capacity,
      seatsAvailable: cabin.seatsAvailable,
      priceMinor: cabin.fares.adultMinor,
      fares: {
        adultMinor: cabin.fares.adultMinor,
        childMinor: cabin.fares.childMinor,
        infantMinor: cabin.fares.infantMinor,
      },
      currency: cabin.currency,
      freeBagCount: cabin.freeBagCount,
      maxWeightKgPerBag: cabin.maxWeightKgPerBag,
    })),
    lastScheduleChangeAt: flight.lastScheduleChangeAt ?? null,
    createdAt,
    updatedAt,
  };
};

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
    private readonly auditService?: AuditService,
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
  // FLT-03: create a flight
  // ==========================================

  // FLT-03: the moderator's airline gets a flight with a number, departure and arrival airports
  // from the predefined list (FLT-02), and departure / arrival date-times entered in each airport's
  // local time and stored in UTC. Rejected: identical airports, an arrival not after the departure
  // (compared in UTC), a departure in the past, and a flight number the airline already uses on the
  // same departure date (the local date at the departure airport).
  async createFlight(
    dto: CreateFlightDto,
    moderatorUserId: string,
  ): Promise<FlightResponse> {
    const airlineId = await this.assignedAirlineId(moderatorUserId);
    const airlineActive = await this.airlineModel
      .exists({ _id: airlineId, isActive: true })
      .exec();
    if (!airlineActive) throw airlineNotFound();

    const schedule = await this.resolveSchedule({
      originAirportId: dto.originAirportId,
      destinationAirportId: dto.destinationAirportId,
      departureLocal: dto.departureLocal,
      arrivalLocal: dto.arrivalLocal,
    });

    const flightNumber = dto.flightNumber;
    const taken = await this.flightModel
      .exists({
        airlineId,
        flightNumber,
        departureLocalDate: schedule.departureLocalDate,
      })
      .exec();
    if (taken) {
      throw flightNumberTaken(flightNumber, schedule.departureLocalDate);
    }

    try {
      const flight = await this.flightModel.create({
        airlineId,
        flightNumber,
        ...schedule,
        status: FlightStatus.SCHEDULED,
        cabins: [],
        lastScheduleChangeAt: null,
        cancelledAt: null,
        cancellationReason: null,
      });
      return toFlightResponse(flight);
    } catch (error) {
      // A parallel request took the same number and date first (unique index).
      if (isDuplicateKey(error)) {
        throw flightNumberTaken(flightNumber, schedule.departureLocalDate);
      }
      throw error;
    }
  }

  // ==========================================
  // FLT-03, FLT-30: read a flight
  // ==========================================

  // Public flight details. A Scheduled flight whose departure time has passed is Departed (FLT-30).
  async getFlight(id: string): Promise<FlightResponse> {
    return toFlightResponse(await this.findFlightById(id));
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
        {
          _id: id,
          status: FlightStatus.SCHEDULED,
          departureUtc: { $lte: now },
        },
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

  // FLT-30: records Departed for every Scheduled flight whose departure time has passed.
  async syncDepartedStatus(): Promise<{ modifiedCount: number }> {
    const result = await this.flightModel
      .updateMany(
        { status: FlightStatus.SCHEDULED, departureUtc: { $lte: new Date() } },
        { $set: { status: FlightStatus.DEPARTED } },
      )
      .exec();
    return { modifiedCount: result.modifiedCount };
  }

  // ==========================================
  // FLT-04: cabin categories
  // ==========================================

  // FLT-04: adds a cabin category from {Economy, Premium Economy, Business, First}, each used at
  // most once per flight. One conditional update: the class is pushed only if the flight does not
  // have it yet and is still Scheduled and in the future, so parallel requests cannot add a class
  // twice.
  async addCabin(
    flightId: string,
    dto: CreateCabinDto,
    moderatorUserId: string,
  ): Promise<FlightResponse> {
    const flight = await this.findOwnedFlight(flightId, moderatorUserId);
    await this.assertFlightIsEditable(flight);
    if (flight.cabins.some((cabin) => cabin.cabinClass === dto.cabinClass)) {
      throw cabinClassTaken(dto.cabinClass);
    }

    const cabin = {
      _id: new Types.ObjectId(),
      cabinClass: dto.cabinClass,
      capacity: dto.capacity,
      seatsAvailable: dto.capacity,
      heldCount: 0,
      confirmedCount: 0,
      priceMinor: dto.priceMinor,
      fares: faresFor(dto.priceMinor),
      currency: getBookingCurrency(),
      freeBagCount: dto.freeBagCount,
      maxWeightKgPerBag: dto.maxWeightKgPerBag,
    };

    const updated = await this.flightModel
      .findOneAndUpdate(
        {
          ...editableFilter(flight._id),
          'cabins.cabinClass': { $ne: dto.cabinClass },
        },
        { $push: { cabins: cabin } },
        { returnDocument: 'after', runValidators: true },
      )
      .exec();
    if (updated) return toFlightResponse(updated);

    // Nothing matched: work out why from the flight as it is now.
    const now = await this.findFlightById(flightId);
    await this.assertFlightIsEditable(now);
    throw cabinClassTaken(dto.cabinClass);
  }

  // FLT-04 / FLT-05: changes one cabin's price and/or seat count.
  async updateCabin(
    flightId: string,
    cabinId: string,
    dto: UpdateCabinDto,
    moderatorUserId: string,
  ): Promise<FlightResponse> {
    if (dto.capacity === undefined && dto.priceMinor === undefined) {
      throw nothingToChange();
    }
    if (!isValidObjectId(cabinId)) throw cabinNotFound();
    return this.updateFlight(
      flightId,
      {
        cabins: [
          { cabinId, capacity: dto.capacity, priceMinor: dto.priceMinor },
        ],
      },
      moderatorUserId,
    );
  }

  // ==========================================
  // FLT-05: edit a flight
  // ==========================================

  // FLT-05: the moderator edits the departure/arrival times, cabin prices and cabin seat counts of
  // their own Scheduled flight, and its airports while it has no booking (held or confirmed seat).
  // - Seat counts cannot go below the seats already booked or held.
  // - A price change only updates the cabin's fares; bookings keep the fare they were made at.
  // - Any time change notifies passengers with Confirmed bookings, after the change is saved.
  // Everything is one conditional update, so the checks still hold at the moment of writing even
  // while bookings change the seat counters in parallel.
  async updateFlight(
    flightId: string,
    dto: UpdateFlightDto,
    moderatorUserId: string,
  ): Promise<FlightResponse> {
    const scheduleFields = [
      'originAirportId',
      'destinationAirportId',
      'departureLocal',
      'arrivalLocal',
    ] as const;
    const changesSchedule = scheduleFields.some((f) => dto[f] !== undefined);
    if (!changesSchedule && !dto.cabins?.length) throw nothingToChange();

    const cabinChanges = dto.cabins ?? [];
    const ids = cabinChanges.map((change) => change.cabinId);
    if (new Set(ids).size !== ids.length) {
      throw fieldError('cabins', 'Each cabin can appear only once');
    }
    for (const change of cabinChanges) {
      if (change.capacity === undefined && change.priceMinor === undefined) {
        throw fieldError(
          'cabins',
          `Cabin ${change.cabinId}: nothing to change`,
        );
      }
    }

    const flight = await this.findOwnedFlight(flightId, moderatorUserId);
    await this.assertFlightIsEditable(flight);
    for (const change of cabinChanges) {
      if (!flight.cabins.some((c) => c._id.toString() === change.cabinId)) {
        throw cabinNotFound();
      }
    }

    const airportsChanging =
      (dto.originAirportId !== undefined &&
        dto.originAirportId !== flight.originAirportId) ||
      (dto.destinationAirportId !== undefined &&
        dto.destinationAirportId !== flight.destinationAirportId);
    if (airportsChanging && hasBookings(flight)) throw flightHasBookings();

    // The new schedule, validated as a whole as on creation.
    const schedule = changesSchedule
      ? await this.resolveSchedule({
          originAirportId: dto.originAirportId ?? flight.originAirportId,
          destinationAirportId:
            dto.destinationAirportId ?? flight.destinationAirportId,
          departureLocal: dto.departureLocal ?? flight.departureLocal,
          arrivalLocal: dto.arrivalLocal ?? flight.arrivalLocal,
        })
      : null;
    const timesChanged =
      schedule !== null &&
      (schedule.departureUtc.getTime() !== flight.departureUtc.getTime() ||
        schedule.arrivalUtc.getTime() !== flight.arrivalUtc.getTime());

    if (
      schedule &&
      schedule.departureLocalDate !== flight.departureLocalDate &&
      (await this.flightModel
        .exists({
          _id: { $ne: flight._id },
          airlineId: flight.airlineId,
          flightNumber: flight.flightNumber,
          departureLocalDate: schedule.departureLocalDate,
        })
        .exec())
    ) {
      throw flightNumberTaken(flight.flightNumber, schedule.departureLocalDate);
    }

    const filter: Record<string, unknown> = { ...editableFilter(flight._id) };
    const guards = cabinChanges
      .filter((change) => change.capacity !== undefined)
      .map((change) => capacityGuard(change.cabinId, change.capacity!));
    if (guards.length) filter.$expr = { $and: guards };
    if (airportsChanging)
      filter.cabins = { $not: { $elemMatch: BOOKED_CABIN } };

    const pipeline: Record<string, unknown>[] = [];
    if (schedule) {
      pipeline.push({
        $set: {
          ...literals(schedule),
          ...(timesChanged && { lastScheduleChangeAt: '$$NOW' }),
        },
      });
    }
    if (cabinChanges.length) {
      pipeline.push({ $set: { cabins: applyCabinChanges(cabinChanges) } });
    }

    let updated: FlightDocument | null;
    try {
      updated = await this.flightModel
        .findOneAndUpdate(filter, pipeline, {
          returnDocument: 'after',
          updatePipeline: true,
        })
        .exec();
    } catch (error) {
      if (isDuplicateKey(error) && schedule) {
        throw flightNumberTaken(
          flight.flightNumber,
          schedule.departureLocalDate,
        );
      }
      throw error;
    }
    if (!updated) {
      await this.explainRejectedUpdate(
        flightId,
        cabinChanges,
        airportsChanging,
      );
    }

    if (timesChanged && this.bookingNotifier) {
      await this.notifyScheduleChange(flight, updated!);
    }
    return toFlightResponse(updated!);
  }

  async updateBaggagePolicy(
    airlineId: string,
    moderatorUserId: string,
    dto: UpdateBaggagePolicyDto,
  ): Promise<BaggagePolicyResponse> {
    await this.assertManagesAirline(airlineId, moderatorUserId);

    const airline = await this.airlineModel
      .findOneAndUpdate(
        { _id: airlineId, isActive: true },
        [
          {
            $set: {
              baggagePolicy: {
                $mergeObjects: [
                  {
                    $literal: {
                      priceMinor: dto.priceMinor,
                      maxExtraBagsPerPassenger: dto.maxExtraBagsPerPassenger,
                    },
                  },
                  {
                    version: {
                      $add: [{ $ifNull: ['$baggagePolicy.version', 0] }, 1],
                    },
                    updatedAt: '$$NOW',
                  },
                ],
              },
            },
          },
        ],
        { new: true, updatePipeline: true },
      )
      .lean<{ baggagePolicy?: BaggagePolicy | null }>()
      .exec();
    if (!airline?.baggagePolicy) throw airlineNotFound();

    const { priceMinor, maxExtraBagsPerPassenger, version, updatedAt } =
      airline.baggagePolicy;

    if (this.auditService) {
      await this.auditService.record({
        actorUserId: moderatorUserId,
        actorRole: AuditActorRole.AIRLINE_MODERATOR,
        action: AuditAction.POLICY_UPDATED,
        targetType: 'AIRLINE',
        targetId: airlineId,
        metadata: {
          policyType: 'BAGGAGE',
          version,
          priceMinor,
          maxExtraBagsPerPassenger,
        },
      });
    }

    return { priceMinor, maxExtraBagsPerPassenger, version, updatedAt };
  }

  async updateCancellationPolicy(
    airlineId: string,
    moderatorUserId: string,
    dto: UpdateCancellationPolicyDto,
  ): Promise<CancellationPolicyResponse> {
    await this.assertManagesAirline(airlineId, moderatorUserId);

    const inputTiers = dto.cancellationTiers ?? dto.tiers ?? [];

    const days = inputTiers.map((t) => t.daysBeforeDeparture);
    if (new Set(days).size !== days.length) {
      throw fieldError(
        'cancellationTiers',
        'Each cancellation tier needs a different daysBeforeDeparture',
      );
    }

    const sortedTiers = [...inputTiers].sort(
      (a, b) => b.daysBeforeDeparture - a.daysBeforeDeparture,
    );
    const tiers = sortedTiers.map((tier) => ({
      minHoursBefore: tier.daysBeforeDeparture * HOURS_PER_DAY,
      refundPercent: tier.refundPercent,
      flatFeeMinor: 0,
    }));

    const airline = await this.airlineModel
      .findOneAndUpdate(
        { _id: airlineId, isActive: true },
        [
          {
            $set: {
              cancellationPolicy: {
                $mergeObjects: [
                  {
                    $literal: {
                      refundable: inputTiers.length > 0,
                      tiers,
                    },
                  },
                  {
                    version: {
                      $add: [
                        { $ifNull: ['$cancellationPolicy.version', 0] },
                        1,
                      ],
                    },
                    updatedAt: '$$NOW',
                  },
                ],
              },
            },
          },
        ],
        { new: true, updatePipeline: true },
      )
      .lean<{ cancellationPolicy?: CancellationPolicy | null }>()
      .exec();
    if (!airline?.cancellationPolicy) throw airlineNotFound();

    const policy = airline.cancellationPolicy;

    if (this.auditService) {
      await this.auditService.record({
        actorUserId: moderatorUserId,
        actorRole: AuditActorRole.AIRLINE_MODERATOR,
        action: AuditAction.POLICY_UPDATED,
        targetType: 'AIRLINE',
        targetId: airlineId,
        metadata: {
          policyType: 'CANCELLATION',
          version: policy.version,
          refundable: policy.refundable,
          tierCount: policy.tiers.length,
        },
      });
    }

    return {
      cancellationTiers: policy.tiers.map((tier) => ({
        daysBeforeDeparture: tier.minHoursBefore / HOURS_PER_DAY,
        refundPercent: tier.refundPercent,
      })),
      cancellationPolicyVersion: policy.version,
      updatedAt: policy.updatedAt,
    };
  }

  calculateCancellationRefund(
    paidMinor: number,
    daysRemaining: number,
    policy?: CancellationPolicy | null,
  ): CancellationRefundCalculation {
    return calculateCancellationRefund(paidMinor, daysRemaining, policy);
  }

  // ==========================================
  // Flight helpers
  // ==========================================

  // The airports exist in the predefined list (FLT-02) and differ; the local date-times are real
  // and exist in each airport's zone; the departure is in the future and the arrival after it.
  private async resolveSchedule(input: {
    originAirportId: string;
    destinationAirportId: string;
    departureLocal: string;
    arrivalLocal: string;
  }): Promise<ResolvedSchedule> {
    if (input.originAirportId === input.destinationAirportId) {
      throw fieldError(
        'destinationAirportId',
        'Departure and arrival airports must be different',
      );
    }
    const airports = await this.referenceDataService.validateAirportsExist({
      originAirportId: input.originAirportId,
      destinationAirportId: input.destinationAirportId,
    });

    const departureUtc = localDateTimeToUtc(
      input.departureLocal,
      airports.originAirportId.timeZone,
      'departureLocal',
    );
    const arrivalUtc = localDateTimeToUtc(
      input.arrivalLocal,
      airports.destinationAirportId.timeZone,
      'arrivalLocal',
    );
    if (departureUtc.getTime() <= Date.now()) {
      throw fieldError('departureLocal', 'The departure must be in the future');
    }
    if (arrivalUtc.getTime() <= departureUtc.getTime()) {
      throw fieldError(
        'arrivalLocal',
        'The arrival must be after the departure (compared in UTC)',
      );
    }

    return {
      originAirportId: input.originAirportId,
      destinationAirportId: input.destinationAirportId,
      departureLocal: input.departureLocal,
      arrivalLocal: input.arrivalLocal,
      departureLocalDate: extractLocalDate(
        input.departureLocal,
        'departureLocal',
      ),
      departureUtc,
      arrivalUtc,
    };
  }

  // The flight exists and belongs to the moderator's airline.
  private async findOwnedFlight(
    flightId: string,
    moderatorUserId: string,
  ): Promise<FlightDocument> {
    const airlineId = await this.assignedAirlineId(moderatorUserId);
    const flight = await this.findFlightById(flightId);
    if (!flight.airlineId.equals(airlineId)) {
      throw moderatorForbidden(
        'You can only manage flights of your own airline',
      );
    }
    return flight;
  }

  private async assignedAirlineId(
    moderatorUserId: string,
  ): Promise<Types.ObjectId> {
    const assigned = await this.usersService.findAssignedProviderId(
      moderatorUserId,
      ProviderType.AIRLINE,
    );
    if (!assigned)
      throw moderatorForbidden('You are not assigned to an airline');
    return new Types.ObjectId(assigned);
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
          {
            _id: flight._id,
            status: FlightStatus.SCHEDULED,
            departureUtc: { $lte: now },
          },
          { $set: { status: FlightStatus.DEPARTED } },
        )
        .exec();
      throw flightNotEditable(FlightStatus.DEPARTED);
    }

    if (flight.status !== FlightStatus.SCHEDULED) {
      throw flightNotEditable(flight.status);
    }
  }

  // The conditional update matched nothing: report why, from the flight as it is now.
  private async explainRejectedUpdate(
    flightId: string,
    cabinChanges: { cabinId: string; capacity?: number }[],
    airportsChanging: boolean,
  ): Promise<never> {
    const flight = await this.findFlightById(flightId);
    await this.assertFlightIsEditable(flight);
    if (airportsChanging && hasBookings(flight)) throw flightHasBookings();
    for (const change of cabinChanges) {
      const cabin = flight.cabins.find(
        (c) => c._id.toString() === change.cabinId,
      );
      if (!cabin) throw cabinNotFound();
      if (change.capacity !== undefined) {
        const taken = cabin.heldCount + cabin.confirmedCount;
        if (change.capacity < taken)
          throw seatsBelowBooked(change.capacity, taken);
      }
    }
    // The flight changed between the check and the write in a way that is fine now.
    throw flightChangedMeanwhile();
  }

  // FLT-05: passengers with Confirmed bookings hear about any time change. Called only once the
  // change is saved; a failure is logged and does not undo the change.
  private async notifyScheduleChange(
    before: FlightDocument,
    after: FlightDocument,
  ): Promise<void> {
    try {
      await this.bookingNotifier!.notifyScheduleChange({
        flightId: after._id.toString(),
        flightNumber: after.flightNumber,
        previousDepartureUtc: before.departureUtc,
        newDepartureUtc: after.departureUtc,
        previousArrivalUtc: before.arrivalUtc,
        newArrivalUtc: after.arrivalUtc,
      });
    } catch (error) {
      this.logger.error(
        `Flight ${after._id.toString()} schedule changed, but notifying passengers failed`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private async assertManagesAirline(
    airlineId: string,
    moderatorUserId: string,
  ): Promise<AirlineDocument> {
    if (!isValidObjectId(airlineId)) throw airlineNotFound();
    const assignedAirlineId = await this.usersService.findAssignedProviderId(
      moderatorUserId,
      ProviderType.AIRLINE,
    );
    if (assignedAirlineId !== airlineId) throw notAssignedAirline();

    const airline = await this.airlineModel
      .findOne({ _id: airlineId, isActive: true })
      .exec();
    if (!airline) throw airlineNotFound();
    return airline;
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
}
