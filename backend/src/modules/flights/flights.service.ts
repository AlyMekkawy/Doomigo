import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types, isValidObjectId } from 'mongoose';

import type {
  AuditActor,
  AuditRecorder,
} from '../../common/audit/audit-recorder';
import { withTransaction } from '../../common/database/with-transaction';
import { CabinClass, Role } from '../../common/enums/shared.enums';
import type { BaggagePolicy } from '../../common/schemas/baggage-policy.schema';
import type { CancellationPolicy } from '../../common/schemas/cancellation-policy.schema';
import { detectImageType } from '../../common/media/detect-image-type';
import {
  imageTooLarge,
  unsupportedImageType,
} from '../../common/media/media.errors';
import { StorageService } from '../../common/media/storage.service';
import { Image, ImageMimeType } from '../../common/schemas/image.schema';
import type { Paginated } from '../../common/dto/pagination-query.dto';
import {
  INFANTS_OCCUPY_SEAT,
  MAX_IMAGE_BYTES,
  getBookingCurrency,
} from '../../config/business.constants';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import type { AirportReference } from '../reference-data/reference-data.service';
import { ProviderType } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { CreateAirlineDto } from './dto/create-airline.dto';
import { CreateCabinDto } from './dto/create-cabin.dto';
import { CreateFlightDto } from './dto/create-flight.dto';
import { SearchFlightsQueryDto } from './dto/search-flights-query.dto';
import { UpdateAirlineDto } from './dto/update-airline.dto';
import { UpdateBaggagePolicyDto } from './dto/update-baggage-policy.dto';
import { UpdateCancellationPolicyDto } from './dto/update-cancellation-policy.dto';
import { UpdateCabinDto } from './dto/update-cabin.dto';
import { UpdateFlightDto } from './dto/update-flight.dto';
import { FlightSearchSortBy, FlightStatus, SortOrder } from './flights.enums';
import { Airline, AirlineDocument } from './schemas/airline.schema';
import {
  CabinInventory,
  Flight,
  FlightDocument,
} from './schemas/flight.schema';
import {
  extractLocalDate,
  localDateTimeToUtc,
  utcOffset,
} from './utils/flight-time.util';

export interface FlightScheduleChangeNotification {
  flightId: string;
  flightNumber: string;
  previousDepartureUtc: Date;
  newDepartureUtc: Date;
  previousArrivalUtc: Date;
  newArrivalUtc: Date;
  // GEN-06: the same times as each airport's clock shows them (YYYY-MM-DDTHH:mm), so the
  // notification can show local times. Airports cannot change once a flight has bookings, so
  // the zones below apply to both the previous and the new times for every notified passenger.
  previousDepartureLocal: string;
  newDepartureLocal: string;
  previousArrivalLocal: string;
  newArrivalLocal: string;
  originTimeZone: string;
  destinationTimeZone: string;
}

// FLT-05 / GEN-06: the flight's new times, for the bookings that copied the old ones.
export interface FlightScheduleUpdate {
  flightId: string;
  departureUtc: Date;
  arrivalUtc: Date;
}

export interface FlightBookingNotifier {
  // Runs in the flight's own transaction, so the bookings' copies of the times are updated with
  // the flight or not at all (they never show a time the flight no longer has).
  applyScheduleChange(
    update: FlightScheduleUpdate,
    session: ClientSession,
  ): Promise<void>;
  // After the commit; a failure is logged and does not undo the change.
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
// FLT-08: the extra-bag policy as clients see it.
export interface BaggagePolicyResponse {
  version: number;
  updatedAt: Date;
  extraBagPriceMinor: number;
  maxExtraBagsPerPassenger: number;
}

// FLT-09: the cancellation tiers as clients see them, in days before departure.
export interface CancellationPolicyResponse {
  version: number;
  updatedAt: Date;
  cancellationTiers: { daysBeforeDeparture: number; refundPercent: number }[];
}

const HOURS_PER_DAY = 24;

export const toCancellationPolicyResponse = (
  policy: CancellationPolicy | null,
): CancellationPolicyResponse | null =>
  policy
    ? {
        version: policy.version,
        updatedAt: policy.updatedAt,
        cancellationTiers: policy.tiers.map((tier) => ({
          daysBeforeDeparture: tier.minHoursBefore / HOURS_PER_DAY,
          refundPercent: tier.refundPercent,
        })),
      }
    : null;

export const toBaggagePolicyResponse = (
  policy: BaggagePolicy | null,
): BaggagePolicyResponse | null =>
  policy
    ? {
        version: policy.version,
        updatedAt: policy.updatedAt,
        extraBagPriceMinor: policy.extraBag.priceMinor,
        maxExtraBagsPerPassenger: policy.extraBag.maxExtraBagsPerPassenger,
      }
    : null;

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

// FLT-06: only a Scheduled flight that has not departed can be cancelled.
const flightNotCancellable = (status: FlightStatus) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'INVALID_STATE_TRANSITION',
    message:
      status === FlightStatus.DEPARTED
        ? 'This flight has departed and can no longer be cancelled'
        : `Only Scheduled flights can be cancelled; this flight is ${status}`,
  });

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

// GEN-06: the IANA time zones of a flight's two airports (FLT-02).
export interface FlightAirportZones {
  originTimeZone: string;
  destinationTimeZone: string;
}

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

// FLT-03 / FLT-30 / GEN-06: a flight with its times in each airport's local time and in UTC.
// departureLocal is in originTimeZone, arrivalLocal in destinationTimeZone; the UTC offsets are
// the zones' offsets at those instants, which also settles a local time the clocks repeat.
export interface FlightResponse {
  id: string;
  airlineId: string;
  flightNumber: string;
  originAirportId: string;
  destinationAirportId: string;
  departureLocal: string;
  arrivalLocal: string;
  originTimeZone: string;
  destinationTimeZone: string;
  departureUtcOffset: string;
  arrivalUtcOffset: string;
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

export const toFlightResponse = (
  flight: FlightDocument,
  zones: FlightAirportZones,
): FlightResponse => {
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
    originTimeZone: zones.originTimeZone,
    destinationTimeZone: zones.destinationTimeZone,
    departureUtcOffset: utcOffset(flight.departureUtc, zones.originTimeZone),
    arrivalUtcOffset: utcOffset(flight.arrivalUtc, zones.destinationTimeZone),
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

// FLT-11: the airline shown with a search result.
export interface FlightSearchAirline {
  id: string;
  name: string;
  code: string;
  logoUrl: string | null;
}

// FLT-11: a matching flight; cabins holds only the categories with enough seats.
export interface FlightSearchResult extends FlightResponse {
  airline: FlightSearchAirline;
}

// FLT-17: an airport as the flight details page names it, from the airport list (FLT-02).
export interface FlightDetailsAirport {
  code: string;
  name: string;
  city: { id: string; name: string };
  country: { code: string; name: string };
}

// FLT-17: "a flight details page showing airline, flight number, airports, local departure and
// arrival times, duration, each cabin category with price, seats remaining and baggage allowance,
// and the airline's cancellation policy". The flight response (local times and zones, GEN-06;
// every cabin with priceMinor, seatsAvailable and its free baggage) plus:
export interface FlightDetails extends FlightResponse {
  airline: FlightSearchAirline;
  originAirport: FlightDetailsAirport;
  destinationAirport: FlightDetailsAirport;
  // From the UTC instants, so it is right across time zones and DST changes.
  durationMinutes: number;
  // The airline's current policy (FLT-09), highest threshold first. No policy, or one without
  // tiers, is non-refundable ("if no tier applies, the refund is 0%"), as PAY-02 shows it.
  cancellationPolicy: {
    refundable: boolean;
    tiers: { daysBeforeDeparture: number; refundPercent: number }[];
  };
}

const MS_PER_MINUTE = 60_000;

const toDetailsAirport = (airport: AirportReference): FlightDetailsAirport => ({
  code: airport.iataCode,
  name: airport.name,
  city: { id: airport.city.id, name: airport.city.name },
  country: { code: airport.country.code, name: airport.country.name },
});

// A flight as the search aggregation returns it, with its active airline joined in.
export type SearchedFlight = FlightDocument & {
  airline: {
    _id: Types.ObjectId;
    name: string;
    code: string;
    logo?: { url?: string } | null;
  };
};

// FLT-11 / SCHEMA.md §4.2: adults and children take a seat; infants only if INFANTS_OCCUPY_SEAT.
export const seatsNeededFor = (counts: {
  adults: number;
  children: number;
  infants: number;
}): number =>
  counts.adults + counts.children + (INFANTS_OCCUPY_SEAT ? counts.infants : 0);

// FLT-15: an inclusive range on the per-person cabin fare; a missing bound is open.
export interface PriceRange {
  minPriceMinor?: number;
  maxPriceMinor?: number;
}

const inPriceRange = (priceMinor: number, range: PriceRange = {}) =>
  (range.minPriceMinor === undefined || priceMinor >= range.minPriceMinor) &&
  (range.maxPriceMinor === undefined || priceMinor <= range.maxPriceMinor);

// FLT-11 / FLT-15 / FLT-12(c): the condition one cabin meets to be listed in a search result:
// enough seats for the passengers and, when given, a per-person fare inside the range and the
// requested cabin class. Used in $elemMatch, so the same cabin must meet all of them.
export const searchCabinCondition = (
  seatsNeeded: number,
  range: PriceRange = {},
  cabinClass?: CabinClass,
): Record<string, unknown> => {
  const fare: Record<string, number> = {};
  if (range.minPriceMinor !== undefined) fare.$gte = range.minPriceMinor;
  if (range.maxPriceMinor !== undefined) fare.$lte = range.maxPriceMinor;
  return {
    ...(cabinClass !== undefined && { cabinClass }),
    seatsAvailable: { $gte: seatsNeeded },
    ...(Object.keys(fare).length > 0 && { 'fares.adultMinor': fare }),
  };
};

// The same condition as an aggregation expression on $$cabin, for the PRICE sort key.
const searchCabinExpression = (
  seatsNeeded: number,
  range: PriceRange,
  cabinClass?: CabinClass,
) => ({
  $and: [
    ...(cabinClass !== undefined
      ? [{ $eq: ['$$cabin.cabinClass', cabinClass] }]
      : []),
    { $gte: ['$$cabin.seatsAvailable', seatsNeeded] },
    ...(range.minPriceMinor !== undefined
      ? [{ $gte: ['$$cabin.fares.adultMinor', range.minPriceMinor] }]
      : []),
    ...(range.maxPriceMinor !== undefined
      ? [{ $lte: ['$$cabin.fares.adultMinor', range.maxPriceMinor] }]
      : []),
  ],
});

// FLT-15: the $sort stage. Ties are broken by departure time, then id, so pages never overlap.
export const searchSortStage = (
  sortBy: FlightSearchSortBy,
  sortOrder: SortOrder,
): Record<string, 1 | -1> => {
  const direction = sortOrder === SortOrder.DESC ? -1 : 1;
  switch (sortBy) {
    case FlightSearchSortBy.PRICE:
      return { lowestPriceMinor: direction, departureUtc: 1, _id: 1 };
    case FlightSearchSortBy.DURATION:
      return { durationMs: direction, departureUtc: 1, _id: 1 };
    default:
      return { departureUtc: direction, _id: 1 };
  }
};

// FLT-12(a): a round-trip search: the outbound flights on departureDate and the return flights
// (the same route reversed) on returnDate, as two independent lists. Any outbound can be booked
// with any return that departs after it arrives (checked by POST /api/flight-bookings).
export interface RoundTripFlightSearchResult {
  outbound: Paginated<FlightSearchResult>;
  return: Paginated<FlightSearchResult>;
}

// One direction of a search: the route, the local departure date and the airports' zones.
interface SearchLeg {
  originAirportId: string;
  destinationAirportId: string;
  departureDate: string;
  zones: FlightAirportZones;
}

export const toFlightSearchResult = (
  flight: SearchedFlight,
  zones: FlightAirportZones,
  seatsNeeded: number,
  priceRange: PriceRange = {},
  cabinClass?: CabinClass,
): FlightSearchResult => {
  const response = toFlightResponse(flight, zones);
  return {
    ...response,
    cabins: response.cabins.filter(
      (cabin) =>
        (cabinClass === undefined || cabin.cabinClass === cabinClass) &&
        cabin.seatsAvailable >= seatsNeeded &&
        inPriceRange(cabin.priceMinor, priceRange),
    ),
    airline: {
      id: flight.airline._id.toString(),
      name: flight.airline.name,
      code: flight.airline.code,
      logoUrl: flight.airline.logo?.url ?? null,
    },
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
  ) {}

  // FLT-05 / GEN-01: who tells passengers about a schedule change. The flight-bookings module
  // registers it on startup (it owns the bookings and imports this module; this module must not
  // import it), the same pattern as PaymentsService.registerBookingHandler. Unset (no
  // flight-bookings module), a change notifies nobody.
  private bookingNotifier: FlightBookingNotifier | null = null;

  registerBookingNotifier(notifier: FlightBookingNotifier): void {
    this.bookingNotifier = notifier;
  }

  // ==========================================
  // FLT-01: Airline Profile Management
  // ==========================================

  // FLT-01: an admin creates an airline profile (the route guard admits admins only).
  // The code is unique; the unique index settles two simultaneous requests.
  async createAirline(
    dto: CreateAirlineDto,
    logoFile?: AirlineLogoFile,
    actor?: AuditActor,
  ): Promise<AirlineResponse> {
    await this.assertCodeFree(dto.code);
    const logo = logoFile ? await this.storeLogo(logoFile) : null;

    try {
      const fields = {
        name: dto.name,
        code: dto.code,
        description: dto.description,
        logo,
      };
      // GEN-07: with the audit recorder registered (always, in the app), the airline and its
      // audit entry commit together; a failed entry also removes the stored logo below.
      const recorder = this.auditRecorder;
      const airline = recorder
        ? await this.insertAirlineAudited(fields, recorder, actor)
        : await this.airlineModel.create(fields);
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
  // FLT-08: extra-bag policy
  // ==========================================

  // FLT-08: the moderator of this airline sets the price per extra bag (> 0) and the maximum
  // number of extra bags per passenger (>= 0). The PUT replaces the policy and increments its
  // version in one update, so two parallel PUTs give versions n+1 and n+2, never a lost one.
  async setBaggagePolicy(
    id: string,
    moderatorUserId: string,
    dto: UpdateBaggagePolicyDto,
  ): Promise<BaggagePolicyResponse> {
    if (!isValidObjectId(id)) throw airlineNotFound();
    const assignedAirlineId = await this.usersService.findAssignedProviderId(
      moderatorUserId,
      ProviderType.AIRLINE,
    );
    if (assignedAirlineId !== id) throw notAssignedAirline();

    const updated = await this.airlineModel
      .findOneAndUpdate(
        { _id: id, isActive: true },
        [
          {
            $set: {
              baggagePolicy: {
                version: {
                  $add: [{ $ifNull: ['$baggagePolicy.version', 0] }, 1],
                },
                updatedAt: '$$NOW',
                extraBag: {
                  $literal: {
                    priceMinor: dto.extraBagPriceMinor,
                    maxExtraBagsPerPassenger: dto.maxExtraBagsPerPassenger,
                  },
                },
              },
            },
          },
        ],
        { returnDocument: 'after', updatePipeline: true },
      )
      .select({ baggagePolicy: 1 })
      .lean<{ baggagePolicy: BaggagePolicy }>()
      .exec();
    if (!updated) throw airlineNotFound();
    return toBaggagePolicyResponse(updated.baggagePolicy)!;
  }

  // FLT-08: an active airline's extra-bag policy, or null when it has not set one (then no
  // extra bags can be added, FLT-19).
  async getBaggagePolicy(id: string): Promise<BaggagePolicyResponse | null> {
    if (!isValidObjectId(id)) throw airlineNotFound();
    const airline = await this.airlineModel
      .findOne({ _id: id, isActive: true })
      .select({ baggagePolicy: 1 })
      .lean<{ baggagePolicy?: BaggagePolicy | null }>()
      .exec();
    if (!airline) throw airlineNotFound();
    return toBaggagePolicyResponse(airline.baggagePolicy ?? null);
  }

  // ==========================================
  // FLT-09: cancellation tiers
  // ==========================================

  // FLT-09: the moderator of this airline replaces its cancellation tiers. Stored in the shared
  // CancellationPolicy shape exactly as hotels store theirs (HTL-10): hours before departure
  // (days x 24), sorted descending, so the shared refund rule (SCHEMA.md §0.4, bookingRefund)
  // applies to both. The version is incremented inside the update, so parallel PUTs never reuse
  // one; $mergeObjects replaces the old policy as a whole and $literal keeps the moderator's
  // values from being read as expressions. New bookings snapshot it (FLT-22).
  async setCancellationPolicy(
    id: string,
    moderatorUserId: string,
    dto: UpdateCancellationPolicyDto,
  ): Promise<CancellationPolicyResponse> {
    if (!isValidObjectId(id)) throw airlineNotFound();
    const assignedAirlineId = await this.usersService.findAssignedProviderId(
      moderatorUserId,
      ProviderType.AIRLINE,
    );
    if (assignedAirlineId !== id) throw notAssignedAirline();

    const tiers = [...dto.cancellationTiers]
      .sort((a, b) => b.daysBeforeDeparture - a.daysBeforeDeparture)
      .map((tier) => ({
        minHoursBefore: tier.daysBeforeDeparture * HOURS_PER_DAY,
        refundPercent: tier.refundPercent,
        flatFeeMinor: 0,
      }));
    const updated = await this.airlineModel
      .findOneAndUpdate(
        { _id: id, isActive: true },
        [
          {
            $set: {
              cancellationPolicy: {
                $mergeObjects: [
                  { $literal: { refundable: tiers.length > 0, tiers } },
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
        { returnDocument: 'after', updatePipeline: true },
      )
      .select({ cancellationPolicy: 1 })
      .lean<{ cancellationPolicy: CancellationPolicy }>()
      .exec();
    if (!updated) throw airlineNotFound();
    return toCancellationPolicyResponse(updated.cancellationPolicy)!;
  }

  // FLT-09: an active airline's cancellation tiers, or null when it has not set any (then its
  // bookings are non-refundable: "if no tier applies, the refund is 0%").
  async getCancellationPolicy(
    id: string,
  ): Promise<CancellationPolicyResponse | null> {
    if (!isValidObjectId(id)) throw airlineNotFound();
    const airline = await this.airlineModel
      .findOne({ _id: id, isActive: true })
      .select({ cancellationPolicy: 1 })
      .lean<{ cancellationPolicy?: CancellationPolicy | null }>()
      .exec();
    if (!airline) throw airlineNotFound();
    return toCancellationPolicyResponse(airline.cancellationPolicy ?? null);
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

    const { schedule, zones } = await this.resolveSchedule({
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
      return toFlightResponse(flight, zones);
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
  // Times are shown in each airport's local time zone (GEN-06).
  // FLT-17: the public flight details page (guests included). Any flight status is shown, so a
  // Cancelled or Departed flight still opens with its status (FLT-30: a Scheduled flight past its
  // departure is recorded as Departed on the way). A flight whose airline is deactivated (ACC-15:
  // its listings are hidden) is a 404, like a missing one.
  async getFlight(id: string): Promise<FlightDetails> {
    const flight = await this.findFlightById(id);
    const [airline, airports] = await Promise.all([
      this.airlineModel
        .findOne({ _id: flight.airlineId, isActive: true })
        .select({ name: 1, code: 1, logo: 1, cancellationPolicy: 1 })
        .lean<{
          _id: Types.ObjectId;
          name: string;
          code: string;
          logo?: { url?: string } | null;
          cancellationPolicy?: CancellationPolicy | null;
        }>()
        .exec(),
      this.referenceDataService.findAirportsByCodes([
        flight.originAirportId,
        flight.destinationAirportId,
      ]),
    ]);
    if (!airline) throw flightNotFound();
    const origin = airports.get(flight.originAirportId);
    const destination = airports.get(flight.destinationAirportId);
    if (!origin || !destination) {
      // Flights only use listed airports (FLT-02): a missing one is a data error, reported and
      // never guessed (GEN-06), as airportZonesOf does.
      this.logger.error(
        `Flight ${flight._id.toString()} uses an airport missing from the airport list`,
      );
      throw new InternalServerErrorException({
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        code: 'INTERNAL_ERROR',
        message: "The flight's airports could not be found",
      });
    }

    const tiers =
      toCancellationPolicyResponse(airline.cancellationPolicy ?? null)
        ?.cancellationTiers ?? [];
    return {
      ...toFlightResponse(flight, {
        originTimeZone: origin.timeZone,
        destinationTimeZone: destination.timeZone,
      }),
      airline: {
        id: airline._id.toString(),
        name: airline.name,
        code: airline.code,
        logoUrl: airline.logo?.url ?? null,
      },
      originAirport: toDetailsAirport(origin),
      destinationAirport: toDetailsAirport(destination),
      durationMinutes: Math.round(
        (flight.arrivalUtc.getTime() - flight.departureUtc.getTime()) /
          MS_PER_MINUTE,
      ),
      cancellationPolicy: {
        refundable:
          (airline.cancellationPolicy?.refundable ?? false) && tiers.length > 0,
        tiers: [...tiers].sort(
          (a, b) => b.daysBeforeDeparture - a.daysBeforeDeparture,
        ),
      },
    };
  }

  // ==========================================
  // FLT-11 / FLT-12 / FLT-15: search flights
  // ==========================================

  // Scheduled flights of active airlines between two listed airports (FLT-02) that depart on the
  // given local date at the departure airport and still have a cabin with enough seats for the
  // passengers. seatsAvailable already excludes booked and held seats (SCHEMA.md §4.2 invariant:
  // capacity = seatsAvailable + heldCount + confirmedCount). Each result lists only the cabins
  // with enough seats, so any of them can be held (FLT-22). An empty page means no flights found.
  // FLT-15: an optional inclusive per-person fare range narrows this further (a flight needs a
  // cabin with enough seats inside the range, and only such cabins are listed); results are sorted
  // by departure time (default), duration or that lowest listed fare, ascending or descending.
  // FLT-12(c): an optional cabin class narrows it the same way (the same cabin must also be of
  // that class, and only it is listed). FLT-12(a): with a returnDate, the return flights (the
  // route reversed, on returnDate at the arrival airport) are searched with the same criteria
  // and both lists are returned; without one, the response is the one-way page as before.
  async searchFlights(
    query: SearchFlightsQueryDto,
  ): Promise<Paginated<FlightSearchResult> | RoundTripFlightSearchResult> {
    const { originAirportId, destinationAirportId, departureDate } = query;
    if (originAirportId === destinationAirportId) {
      throw fieldError(
        'destinationAirportId',
        'Departure and arrival airports must be different',
      );
    }
    const airports = await this.referenceDataService.validateAirportsExist({
      originAirportId,
      destinationAirportId,
    });
    const zones: FlightAirportZones = {
      originTimeZone: airports.originAirportId.timeZone,
      destinationTimeZone: airports.destinationAirportId.timeZone,
    };
    const outbound: SearchLeg = {
      originAirportId,
      destinationAirportId,
      departureDate,
      zones,
    };
    if (query.returnDate === undefined) {
      return this.searchLeg(outbound, query);
    }

    const inbound: SearchLeg = {
      originAirportId: destinationAirportId,
      destinationAirportId: originAirportId,
      departureDate: query.returnDate,
      zones: {
        originTimeZone: zones.destinationTimeZone,
        destinationTimeZone: zones.originTimeZone,
      },
    };
    const [outboundPage, returnPage] = await Promise.all([
      this.searchLeg(outbound, query),
      this.searchLeg(inbound, query),
    ]);
    return { outbound: outboundPage, return: returnPage };
  }

  // One direction of FLT-11 search: every criterion of the query except the route and date,
  // which come from the leg.
  private async searchLeg(
    leg: SearchLeg,
    query: SearchFlightsQueryDto,
  ): Promise<Paginated<FlightSearchResult>> {
    const { originAirportId, destinationAirportId, departureDate, zones } = leg;
    const seatsNeeded = seatsNeededFor(query);
    const priceRange: PriceRange = {
      minPriceMinor: query.minPriceMinor,
      maxPriceMinor: query.maxPriceMinor,
    };
    const { cabinClass, page, limit } = query;
    const [result] = await this.flightModel
      .aggregate<{ items: SearchedFlight[]; total: { count: number }[] }>([
        {
          $match: {
            originAirportId,
            destinationAirportId,
            status: FlightStatus.SCHEDULED,
            // departureLocal is entered in the departure airport's local time (FLT-03), so its
            // date part is exactly "the local date at the departure airport".
            departureLocalDate: departureDate,
            // FLT-30: a Scheduled flight whose departure has passed is Departed.
            departureUtc: { $gt: new Date() },
            cabins: {
              $elemMatch: searchCabinCondition(
                seatsNeeded,
                priceRange,
                cabinClass,
              ),
            },
          },
        },
        {
          $lookup: {
            from: this.airlineModel.collection.name,
            let: { airlineId: '$airlineId' },
            pipeline: [
              {
                $match: {
                  $expr: { $eq: ['$_id', '$$airlineId'] },
                  isActive: true,
                },
              },
              { $project: { name: 1, code: 1, 'logo.url': 1 } },
            ],
            as: 'airline',
          },
        },
        // ACC-15: a deactivated airline has no match, so its flights are dropped here.
        { $unwind: '$airline' },
        // FLT-15 sort keys: the lowest fare among the cabins the result lists, and the duration
        // in UTC (so time zones and DST changes do not distort it).
        {
          $addFields: {
            lowestPriceMinor: {
              $min: {
                $map: {
                  input: {
                    $filter: {
                      input: '$cabins',
                      as: 'cabin',
                      cond: searchCabinExpression(
                        seatsNeeded,
                        priceRange,
                        cabinClass,
                      ),
                    },
                  },
                  as: 'cabin',
                  in: '$$cabin.fares.adultMinor',
                },
              },
            },
            durationMs: { $subtract: ['$arrivalUtc', '$departureUtc'] },
          },
        },
        { $sort: searchSortStage(query.sortBy, query.sortOrder) },
        {
          $facet: {
            items: [
              { $skip: (page - 1) * limit },
              { $limit: limit },
              { $unset: ['lowestPriceMinor', 'durationMs'] },
            ],
            total: [{ $count: 'count' }],
          },
        },
      ])
      .exec();

    return {
      items: result.items.map((flight) =>
        toFlightSearchResult(
          flight,
          zones,
          seatsNeeded,
          priceRange,
          cabinClass,
        ),
      ),
      page,
      limit,
      total: result.total[0]?.count ?? 0,
    };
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
    if (updated) return this.respond(updated);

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
    const resolved = changesSchedule
      ? await this.resolveSchedule({
          originAirportId: dto.originAirportId ?? flight.originAirportId,
          destinationAirportId:
            dto.destinationAirportId ?? flight.destinationAirportId,
          departureLocal: dto.departureLocal ?? flight.departureLocal,
          arrivalLocal: dto.arrivalLocal ?? flight.arrivalLocal,
        })
      : null;
    const schedule = resolved?.schedule ?? null;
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

    const write = (session?: ClientSession) =>
      this.flightModel
        .findOneAndUpdate(filter, pipeline, {
          returnDocument: 'after',
          updatePipeline: true,
          session,
        })
        .exec();
    // GEN-06 / FLT-05: a time change also moves the times the flight's bookings copied, in the
    // same transaction. A booking being made at the same time writes this flight too (its seat
    // reservation), so the two conflict and one retries: no booking keeps the old times.
    const notifier = timesChanged ? this.bookingNotifier : null;
    let updated: FlightDocument | null;
    try {
      updated = notifier
        ? await withTransaction(this.flightModel.db, async (session) => {
            const after = await write(session);
            if (after) {
              await notifier.applyScheduleChange(
                {
                  flightId: after._id.toString(),
                  departureUtc: after.departureUtc,
                  arrivalUtc: after.arrivalUtc,
                },
                session,
              );
            }
            return after;
          })
        : await write();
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

    // The written airports are the resolved ones, so their zones need no second lookup (GEN-06).
    const zones = resolved?.zones ?? (await this.airportZonesOf(updated!));
    if (timesChanged && this.bookingNotifier) {
      await this.notifyScheduleChange(flight, updated!, zones);
    }
    return toFlightResponse(updated!, zones);
  }

  // FLT-03 / FLT-30 / GEN-05: one page of an airline's own flights for the airline console: Scheduled
  // soonest departure first (what leaves next), every other view newest departure first. Airline
  // moderators see only their assigned airline; admins see any.
  async listAirlineFlights(
    airlineId: string,
    query: { status?: FlightStatus; page: number; limit: number },
    user: { id: string; role: Role },
  ): Promise<Paginated<FlightResponse>> {
    if (!isValidObjectId(airlineId)) throw airlineNotFound();
    if (user.role === Role.AIRLINE_MODERATOR) {
      const assigned = await this.assignedAirlineId(user.id);
      if (!assigned.equals(airlineId)) throw moderatorForbidden();
    }
    if (!(await this.airlineModel.exists({ _id: airlineId }).exec())) {
      throw airlineNotFound();
    }

    // Mirrors effectiveStatus: Scheduled flights past departure are shown as Departed.
    const now = new Date();
    const filter: Record<string, unknown> = {
      airlineId: new Types.ObjectId(airlineId),
    };
    if (query.status === FlightStatus.SCHEDULED) {
      Object.assign(filter, { status: FlightStatus.SCHEDULED, departureUtc: { $gt: now } });
    } else if (query.status === FlightStatus.DEPARTED) {
      filter.$or = [
        { status: FlightStatus.DEPARTED },
        { status: FlightStatus.SCHEDULED, departureUtc: { $lte: now } },
      ];
    } else if (query.status) {
      filter.status = query.status;
    }

    const [flights, total] = await Promise.all([
      this.flightModel
        .find(filter)
        .sort(
          query.status === FlightStatus.SCHEDULED
            ? { departureUtc: 1, _id: 1 }
            : { departureUtc: -1, _id: -1 },
        )
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .exec(),
      this.flightModel.countDocuments(filter).exec(),
    ]);
    return {
      items: await Promise.all(flights.map((flight) => this.respond(flight))),
      page: query.page,
      limit: query.limit,
      total,
    };
  }

  // ==========================================
  // Flight helpers
  // ==========================================

  // GEN-06: a stored flight as returned, its times shown in each airport's local time zone.
  private async respond(flight: FlightDocument): Promise<FlightResponse> {
    return toFlightResponse(flight, await this.airportZonesOf(flight));
  }

  // GEN-06: the time zones of the flight's airports, from the predefined list (FLT-02). Flights
  // only use listed airports, so a missing zone is a data error: it is reported, never guessed.
  private async airportZonesOf(flight: {
    _id: Types.ObjectId;
    originAirportId: string;
    destinationAirportId: string;
  }): Promise<FlightAirportZones> {
    const codes = [flight.originAirportId, flight.destinationAirportId];
    const zones = await this.referenceDataService.findAirportTimeZones(codes);
    const originTimeZone = zones.get(flight.originAirportId);
    const destinationTimeZone = zones.get(flight.destinationAirportId);
    if (!originTimeZone || !destinationTimeZone) {
      const missing = codes.filter((code) => !zones.get(code)).join(', ');
      this.logger.error(
        `Flight ${flight._id.toString()} uses airports without a time zone in the airport list: ${missing}`,
      );
      throw new InternalServerErrorException({
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        code: 'INTERNAL_ERROR',
        message: "The flight's airport time zones could not be found",
      });
    }
    return { originTimeZone, destinationTimeZone };
  }

  // The airports exist in the predefined list (FLT-02) and differ; the local date-times are real
  // and exist in each airport's zone; the departure is in the future and the arrival after it.
  // Also returns the airports' zones, so the response needs no second lookup (GEN-06).
  private async resolveSchedule(input: {
    originAirportId: string;
    destinationAirportId: string;
    departureLocal: string;
    arrivalLocal: string;
  }): Promise<{ schedule: ResolvedSchedule; zones: FlightAirportZones }> {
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
      schedule: {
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
      },
      zones: {
        originTimeZone: airports.originAirportId.timeZone,
        destinationTimeZone: airports.destinationAirportId.timeZone,
      },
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
    zones: FlightAirportZones,
  ): Promise<void> {
    try {
      await this.bookingNotifier!.notifyScheduleChange({
        flightId: after._id.toString(),
        flightNumber: after.flightNumber,
        previousDepartureUtc: before.departureUtc,
        newDepartureUtc: after.departureUtc,
        previousArrivalUtc: before.arrivalUtc,
        newArrivalUtc: after.arrivalUtc,
        previousDepartureLocal: before.departureLocal,
        newDepartureLocal: after.departureLocal,
        previousArrivalLocal: before.arrivalLocal,
        newArrivalLocal: after.arrivalLocal,
        originTimeZone: zones.originTimeZone,
        destinationTimeZone: zones.destinationTimeZone,
      });
    } catch (error) {
      this.logger.error(
        `Flight ${after._id.toString()} schedule changed, but notifying passengers failed`,
        error instanceof Error ? error.stack : String(error),
      );
    }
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

  // ==========================================
  // FLT-19 / FLT-21 / FLT-22: seats for bookings (called by flight-bookings)
  // ==========================================

  // What a booking needs from its flights: the cabin fares and limits (FLT-04, FLT-12), the
  // airline's extra-bag policy (FLT-08) and cancellation policy (snapshotted with the booking),
  // and the airports' time zones (GEN-06). With a session, read inside the booking's transaction.
  // airlineActive is only a read: the booking itself claims the airline with a write
  // (claimActiveAirline), so a deactivation racing it conflicts (ACC-15).
  async findFlightsForBooking(
    ids: string[],
    session?: import('mongoose').ClientSession,
  ): Promise<Map<string, FlightForBooking>> {
    const valid = [...new Set(ids)].filter((id) => isValidObjectId(id));
    if (valid.length === 0) return new Map();
    const flights = await this.flightModel
      .find({ _id: { $in: valid } })
      .select({
        airlineId: 1,
        flightNumber: 1,
        originAirportId: 1,
        destinationAirportId: 1,
        departureLocal: 1,
        arrivalLocal: 1,
        departureLocalDate: 1,
        departureUtc: 1,
        arrivalUtc: 1,
        status: 1,
        cabins: 1,
      })
      .session(session ?? null)
      .lean<StoredBookingFlight[]>()
      .exec();
    if (flights.length === 0) return new Map();

    const airlines = await this.airlineModel
      .find({ _id: { $in: flights.map((flight) => flight.airlineId) } })
      .select({
        name: 1,
        code: 1,
        isActive: 1,
        baggagePolicy: 1,
        cancellationPolicy: 1,
      })
      .session(session ?? null)
      .lean<StoredBookingAirline[]>()
      .exec();
    const airlineById = new Map(
      airlines.map((airline) => [airline._id.toString(), airline]),
    );
    const zones = await this.referenceDataService.findAirportTimeZones(
      flights.flatMap((flight) => [
        flight.originAirportId,
        flight.destinationAirportId,
      ]),
    );
    const zoneOf = (code: string) => {
      const zone = zones.get(code);
      // Flights only use airports from the list (FLT-02), so this means broken reference data.
      if (!zone) throw new Error(`Airport ${code} has no time zone`);
      return zone;
    };

    const result = new Map<string, FlightForBooking>();
    for (const flight of flights) {
      const airline = airlineById.get(flight.airlineId.toString());
      if (!airline) continue;
      result.set(flight._id.toString(), {
        id: flight._id.toString(),
        airline: {
          id: airline._id.toString(),
          name: airline.name,
          code: airline.code,
          active: airline.isActive,
          baggagePolicy: airline.baggagePolicy ?? null,
          cancellationPolicy: airline.cancellationPolicy ?? null,
        },
        flightNumber: flight.flightNumber,
        originAirportId: flight.originAirportId,
        destinationAirportId: flight.destinationAirportId,
        originTimeZone: zoneOf(flight.originAirportId),
        destinationTimeZone: zoneOf(flight.destinationAirportId),
        departureLocal: flight.departureLocal,
        arrivalLocal: flight.arrivalLocal,
        departureLocalDate: flight.departureLocalDate,
        departureUtc: flight.departureUtc,
        arrivalUtc: flight.arrivalUtc,
        status: flight.status,
        cabins: flight.cabins.map((cabin) => ({
          id: cabin._id.toString(),
          cabinClass: cabin.cabinClass,
          seatsAvailable: cabin.seatsAvailable,
          fares: {
            adultMinor: cabin.fares.adultMinor,
            childMinor: cabin.fares.childMinor,
            infantMinor: cabin.fares.infantMinor,
          },
          currency: cabin.currency,
          freeBagCount: cabin.freeBagCount,
          maxWeightKgPerBag: cabin.maxWeightKgPerBag,
        })),
      });
    }
    return result;
  }

  // FLT-22: SCHEMA.md §4.2 "Reserve n", as one conditional update: it only matches while the
  // flight is Scheduled, has not departed and the cabin still has n seats, so parallel holds
  // can never take more seats than are available.
  async reserveSeats(
    flightId: string,
    cabinId: string,
    seatCount: number,
    now: Date,
    session: import('mongoose').ClientSession,
  ): Promise<void> {
    const result = await this.flightModel
      .updateOne(
        {
          _id: flightId,
          status: FlightStatus.SCHEDULED,
          departureUtc: { $gt: now },
          cabins: {
            $elemMatch: {
              _id: new Types.ObjectId(cabinId),
              seatsAvailable: { $gte: seatCount },
            },
          },
        },
        {
          $inc: {
            'cabins.$.seatsAvailable': -seatCount,
            'cabins.$.heldCount': seatCount,
          },
        },
        { session },
      )
      .exec();
    if (result.modifiedCount === 0) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: 'INSUFFICIENT_INVENTORY',
        message: 'Not enough seats are available on this flight',
      });
    }
  }

  // FLT-22: SCHEMA.md §4.2 "Release hold n" (heldCount -= n, seatsAvailable += n). Only
  // matches while at least n seats are held, so no counter can go below 0; a mismatch means
  // the data is inconsistent, and the caller's transaction is aborted.
  async releaseSeats(
    flightId: string,
    cabinId: string,
    seatCount: number,
    session: import('mongoose').ClientSession,
  ): Promise<void> {
    const result = await this.flightModel
      .updateOne(
        {
          _id: flightId,
          cabins: {
            $elemMatch: {
              _id: new Types.ObjectId(cabinId),
              heldCount: { $gte: seatCount },
            },
          },
        },
        {
          $inc: {
            'cabins.$.seatsAvailable': seatCount,
            'cabins.$.heldCount': -seatCount,
          },
        },
        { session },
      )
      .exec();
    if (result.modifiedCount === 0) {
      throw new Error(
        `Cannot release ${seatCount} held seat(s) on flight ${flightId}, cabin ${cabinId}`,
      );
    }
  }

  // FLT-23: "convert the held seats into booked seats" (SCHEMA.md §4.2 "Confirm n":
  // heldCount -= n, confirmedCount += n), inside the confirmation transaction. Conditional on
  // heldCount >= n; otherwise it throws and the confirmation aborts.
  async confirmSeats(
    flightId: string,
    cabinId: string,
    seatCount: number,
    session: import('mongoose').ClientSession,
  ): Promise<void> {
    if (seatCount === 0) return;
    const result = await this.flightModel
      .updateOne(
        {
          _id: flightId,
          cabins: {
            $elemMatch: {
              _id: new Types.ObjectId(cabinId),
              heldCount: { $gte: seatCount },
            },
          },
        },
        {
          $inc: {
            'cabins.$.heldCount': -seatCount,
            'cabins.$.confirmedCount': seatCount,
          },
        },
        { session },
      )
      .exec();
    if (result.modifiedCount === 0) {
      throw new Error(
        `Cannot confirm ${seatCount} held seat(s) on flight ${flightId}, cabin ${cabinId}`,
      );
    }
  }

  // ==========================================
  // FLT-06: an airline cancels a flight
  // ==========================================

  // FLT-29: a flight of the moderator's own airline, any status, as GET /api/flights/:id returns
  // it (its cabins carry the seats remaining). Another airline's flight -> 403; unknown -> 404.
  async getOwnedFlight(
    flightId: string,
    moderatorUserId: string,
  ): Promise<FlightResponse> {
    return this.respond(await this.findOwnedFlight(flightId, moderatorUserId));
  }

  // FLT-06: the airline's moderator cancels a Scheduled flight that has not departed. One
  // conditional update (FLT-30's editable filter), so of two requests at once only one cancels
  // it and the other gets 409. Once Cancelled, the flight is out of search and reserveSeats
  // (both require Scheduled). Its bookings are handled by flight-bookings
  // (FlightCancellationService), which owns them.
  async cancelFlight(
    flightId: string,
    moderatorUserId: string,
    reason: string | null,
  ): Promise<FlightResponse> {
    const flight = await this.findOwnedFlight(flightId, moderatorUserId);
    const cancelled = await this.flightModel
      .findOneAndUpdate(
        editableFilter(flight._id),
        {
          $set: {
            status: FlightStatus.CANCELLED,
            cancelledAt: new Date(),
            cancellationReason: reason,
          },
        },
        { returnDocument: 'after' },
      )
      .exec();
    if (!cancelled) {
      // Explained from the flight as it is now (findFlightById records a Scheduled flight past
      // its departure as Departed, FLT-30): departed, or no longer Scheduled.
      const current = await this.findFlightById(flightId);
      throw flightNotCancellable(current.status);
    }
    return this.respond(cancelled);
  }

  // FLT-06 (and FLT-26 later): SCHEMA.md §4.2 "Cancel confirmed n": confirmedCount -= n,
  // seatsAvailable += n, inside the booking's cancellation transaction. The seats always go back
  // to seatsAvailable, so capacity = available + held + confirmed keeps holding; on a Cancelled
  // or departed flight they can't be booked anyway (reserveSeats requires Scheduled and a future
  // departure). Conditional on confirmedCount >= n; otherwise it throws and the cancellation
  // aborts.
  async cancelConfirmedSeats(
    flightId: string,
    cabinId: string,
    seatCount: number,
    session: import('mongoose').ClientSession,
  ): Promise<void> {
    if (seatCount === 0) return;
    const result = await this.flightModel
      .updateOne(
        {
          _id: flightId,
          cabins: {
            $elemMatch: {
              _id: new Types.ObjectId(cabinId),
              confirmedCount: { $gte: seatCount },
            },
          },
        },
        {
          $inc: {
            'cabins.$.confirmedCount': -seatCount,
            'cabins.$.seatsAvailable': seatCount,
          },
        },
        { session },
      )
      .exec();
    if (result.modifiedCount === 0) {
      throw new Error(
        `Cannot cancel ${seatCount} confirmed seat(s) on flight ${flightId}, cabin ${cabinId}`,
      );
    }
  }

  // GEN-11: the current arrival time and status of these flights, so a booking completes on its
  // flights as they are now (FLT-05 may have moved them since the booking snapshotted them). One
  // query, no airline or airport lookups; unknown ids are absent. ITN-27 reads the departure to
  // place a linked booking on its itinerary day.
  async findFlightTimes(ids: string[]): Promise<
    Map<
      string,
      { departureUtc: Date; arrivalUtc: Date; status: FlightStatus }
    >
  > {
    const valid = [...new Set(ids)].filter((id) => isValidObjectId(id));
    if (valid.length === 0) return new Map();
    const flights = await this.flightModel
      .find({ _id: { $in: valid } })
      .select({ departureUtc: 1, arrivalUtc: 1, status: 1 })
      .lean<
        {
          _id: Types.ObjectId;
          departureUtc: Date;
          arrivalUtc: Date;
          status: FlightStatus;
        }[]
      >()
      .exec();
    return new Map(
      flights.map((flight) => [
        flight._id.toString(),
        {
          departureUtc: flight.departureUtc,
          arrivalUtc: flight.arrivalUtc,
          status: flight.status,
        },
      ]),
    );
  }

  // FLT-06: the Cancelled flights (id and the moderator's reason), so the booking sweep can
  // finish a cancellation that was interrupted (bookings still Pending Payment or Confirmed).
  async findCancelledFlights(): Promise<
    { id: string; cancellationReason: string | null }[]
  > {
    const flights = await this.flightModel
      .find({ status: FlightStatus.CANCELLED })
      .select({ _id: 1, cancellationReason: 1 })
      .lean<{ _id: Types.ObjectId; cancellationReason?: string | null }[]>()
      .exec();
    return flights.map((flight) => ({
      id: flight._id.toString(),
      cancellationReason: flight.cancellationReason ?? null,
    }));
  }

  // ACC-15: an admin deactivates (active = false) or reactivates the airline. One
  // conditional update on the expected current state, so of two requests at once only one
  // changes it; the other gets INVALID_STATE. `session`: the caller's transaction (GEN-07:
  // with its audit entry).
  async setAirlineActive(
    id: string,
    active: boolean,
    session?: import('mongoose').ClientSession,
  ): Promise<
    | { outcome: 'CHANGED'; name: string }
    | { outcome: 'NOT_FOUND' }
    | { outcome: 'INVALID_STATE' }
  > {
    if (!isValidObjectId(id)) return { outcome: 'NOT_FOUND' };
    const current = await this.airlineModel
      .findById(id)
      .select({ name: 1, isActive: 1 })
      .session(session ?? null)
      .lean<{ name: string; isActive: boolean }>()
      .exec();
    if (!current) return { outcome: 'NOT_FOUND' };
    if (current.isActive === active) return { outcome: 'INVALID_STATE' };

    const result = await this.airlineModel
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

  // ACC-13: inside the moderator-creation transaction, claims an active airline with a real
  // write (updatedAt changes), so a concurrent deactivation (ACC-15, also a write) conflicts
  // with it and one of the two transactions is retried, seeing the other's result. A read,
  // or an update that changes nothing, would not conflict. Returns whether it matched.
  async claimActiveAirline(
    id: string,
    session: import('mongoose').ClientSession,
  ): Promise<boolean> {
    if (!isValidObjectId(id)) return false;
    const result = await this.airlineModel
      .updateOne(
        { _id: id, isActive: true },
        { $set: { updatedAt: new Date() } },
        { session },
      )
      .exec();
    return result.matchedCount === 1;
  }

  // BON-01 / ACC-17: airline display names by id (active or not), for admin listings and analytics.
  async findNamesByIds(ids: string[]): Promise<Map<string, string>> {
    const validIds = [...new Set(ids)].filter((id) => isValidObjectId(id));
    if (validIds.length === 0) return new Map();

    const airlines = await this.airlineModel
      .find({ _id: { $in: validIds } })
      .select({ name: 1 })
      .lean<{ _id: Types.ObjectId; name: string }[]>()
      .exec();
    return new Map(airlines.map((airline) => [airline._id.toString(), airline.name]));
  }

  // BON-01: summaries of all active airlines, for admin analytics overview.
  async findAllSummaries(): Promise<{ id: string; name: string }[]> {
    const airlines = await this.airlineModel
      .find({ isActive: true })
      .select({ name: 1 })
      .lean<{ _id: Types.ObjectId; name: string }[]>()
      .exec();
    return airlines.map((a) => ({ id: a._id.toString(), name: a.name }));
  }

  // ACC-15: every airline, active or not, for the admin providers list.
  async findAllForAdmin(): Promise<
    { id: string; name: string; isActive: boolean; createdAt: Date | null }[]
  > {
    const airlines = await this.airlineModel
      .find()
      .select({ name: 1, isActive: 1, createdAt: 1 })
      .lean<{ _id: Types.ObjectId; name: string; isActive: boolean; createdAt?: Date }[]>()
      .exec();
    return airlines.map((a) => ({
      id: a._id.toString(),
      name: a.name,
      isActive: a.isActive,
      createdAt: a.createdAt ?? null,
    }));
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

  // GEN-07: the new airline and its PROVIDER_CREATED entry, in one transaction.
  private insertAirlineAudited(
    fields: Pick<Airline, 'name' | 'code' | 'description' | 'logo'>,
    recorder: AuditRecorder,
    actor: AuditActor | undefined,
  ): Promise<AirlineDocument> {
    return withTransaction(this.airlineModel.db, async (session) => {
      const [airline] = await this.airlineModel.create([fields], { session });
      await recorder(
        {
          actorUserId: actor?.id ?? null,
          actorRole: actor ? 'ADMIN' : 'SYSTEM',
          action: 'PROVIDER_CREATED',
          targetType: ProviderType.AIRLINE,
          targetId: airline._id,
          metadata: { name: airline.name, code: airline.code },
          ip: actor?.ip ?? null,
        },
        session,
      );
      return airline;
    });
  }

  // FLT-28: what seat selection needs from one cabin of a flight: whether the flight still takes
  // seat choices (FLT-30: Scheduled, departure in the future) and the cabin's class and seat
  // count, from which its seat map is generated. A read only; with a session, read inside the
  // caller's transaction. Null for an unknown flight or a cabin that is not on it.
  async findCabinForSeats(
    flightId: string,
    cabinId: string,
    session?: import('mongoose').ClientSession,
  ): Promise<{
    status: FlightStatus;
    departureUtc: Date;
    cabinClass: CabinClass;
    capacity: number;
  } | null> {
    if (!isValidObjectId(flightId) || !isValidObjectId(cabinId)) return null;
    const flight = await this.flightModel
      .findById(flightId)
      .select({ status: 1, departureUtc: 1, cabins: 1 })
      .session(session ?? null)
      .lean<{
        status: FlightStatus;
        departureUtc: Date;
        cabins: {
          _id: Types.ObjectId;
          cabinClass: CabinClass;
          capacity: number;
        }[];
      }>()
      .exec();
    const cabin = flight?.cabins.find(
      (each) => each._id.toString() === cabinId,
    );
    if (!flight || !cabin) return null;
    return {
      status: flight.status,
      departureUtc: flight.departureUtc,
      cabinClass: cabin.cabinClass,
      capacity: cabin.capacity,
    };
  }
}

// FLT-19 / FLT-21 / FLT-22: one flight as a booking sees it (findFlightsForBooking).
export interface FlightForBooking {
  id: string;
  airline: {
    id: string;
    name: string;
    code: string;
    active: boolean;
    baggagePolicy: BaggagePolicy | null;
    cancellationPolicy: CancellationPolicy | null;
  };
  flightNumber: string;
  originAirportId: string;
  destinationAirportId: string;
  originTimeZone: string;
  destinationTimeZone: string;
  departureLocal: string;
  arrivalLocal: string;
  departureLocalDate: string;
  departureUtc: Date;
  arrivalUtc: Date;
  status: FlightStatus;
  cabins: {
    id: string;
    cabinClass: CabinClass;
    seatsAvailable: number;
    fares: { adultMinor: number; childMinor: number; infantMinor: number };
    currency: string;
    freeBagCount: number;
    maxWeightKgPerBag: number;
  }[];
}

interface StoredBookingFlight {
  _id: Types.ObjectId;
  airlineId: Types.ObjectId;
  flightNumber: string;
  originAirportId: string;
  destinationAirportId: string;
  departureLocal: string;
  arrivalLocal: string;
  departureLocalDate: string;
  departureUtc: Date;
  arrivalUtc: Date;
  status: FlightStatus;
  cabins: {
    _id: Types.ObjectId;
    cabinClass: CabinClass;
    seatsAvailable: number;
    fares: { adultMinor: number; childMinor: number; infantMinor: number };
    currency: string;
    freeBagCount: number;
    maxWeightKgPerBag: number;
  }[];
}

interface StoredBookingAirline {
  _id: Types.ObjectId;
  name: string;
  code: string;
  isActive: boolean;
  baggagePolicy?: BaggagePolicy | null;
  cancellationPolicy?: CancellationPolicy | null;
}
