import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types, isValidObjectId } from 'mongoose';
import {
  LINKABLE_BOOKING_STATUSES,
  LinkableBooking,
} from '../../common/booking/linkable-booking';
import { withTransaction } from '../../common/database/with-transaction';
import { BookingStatus } from '../../common/enums/shared.enums';
import type {
  ContentRemovedHandler,
  ModerationDeleteResult,
  ModerationHideInput,
  ModerationTarget,
} from '../../common/moderation/moderation-target';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { Image, ImageMimeType } from '../../common/schemas/image.schema';
import {
  ImageUploadService,
  UploadedImageFile,
} from '../../common/media/image-upload.service';
import { imageLimitReached } from '../../common/media/media.errors';
import { StorageService } from '../../common/media/storage.service';
import {
  MAX_ACTIVITIES_PER_DAY,
  MAX_BUDGET_ENTRIES_PER_DAY,
  MAX_IMAGES_PER_ENTITY,
  MAX_ITINERARY_DAYS,
  MAX_LINKED_BOOKINGS,
  MAX_TRANSPORT_COSTS,
} from '../../config/business.constants';
import { FlightBookingsService } from '../flight-bookings/flight-bookings.service';
import { HotelBookingsService } from '../hotel-bookings/hotel-bookings.service';
import { FlightSearchSortBy, SortOrder } from '../flights/flights.enums';
import { FlightsService } from '../flights/flights.service';
import type {
  FlightSearchResult,
  RoundTripFlightSearchResult,
} from '../flights/flights.service';
import { HotelsService } from '../hotels/hotels.service';
import type { HotelSearchResult } from '../hotels/hotels.service';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { AddItineraryDayDto } from './dto/add-itinerary-day.dto';
import { CreateActivityDto } from './dto/create-activity.dto';
import { CreateBudgetEntryDto } from './dto/create-budget-entry.dto';
import { CreateItineraryDto } from './dto/create-itinerary.dto';
import { CreateTransportCostDto } from './dto/create-transport-cost.dto';
import { SearchItineraryFlightsQueryDto } from './dto/search-itinerary-flights-query.dto';
import { SearchItineraryHotelsQueryDto } from './dto/search-itinerary-hotels-query.dto';
import { ReorderItineraryDaysDto } from './dto/reorder-itinerary-days.dto';
import { UpdateActivityDto } from './dto/update-activity.dto';
import { UpdateBudgetEntryDto } from './dto/update-budget-entry.dto';
import { UpdateTransportCostDto } from './dto/update-transport-cost.dto';
import { UpdateItineraryDayDto } from './dto/update-itinerary-day.dto';
import { UpdateItineraryDto } from './dto/update-itinerary.dto';
import { LinkItineraryBookingDto } from './dto/link-itinerary-booking.dto';
import {
  BudgetCategory,
  ItineraryFlightTripType,
  LinkedBookingType,
  TransportMode,
  Visibility,
} from './itineraries.enums';
import {
  buildItineraryPdfContent,
  pdfFileName,
  renderItineraryPdf,
} from './itinerary-pdf';
import {
  Activity,
  BudgetEntry,
  ClonedFrom,
  Itinerary,
  ItineraryDay,
  LinkedBooking,
  TransportCost,
} from './schemas/itinerary.schema';

export interface ItineraryResponse {
  id: string;
  title: string;
  countryIds: string[];
  startDate: string;
  visibility: Visibility;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredItinerary {
  _id: Types.ObjectId;
  title: string;
  countryIds: string[];
  startDate: string;
  visibility: Visibility;
  createdAt: Date;
  updatedAt: Date;
}

const RESPONSE_FIELDS = {
  title: 1,
  countryIds: 1,
  startDate: 1,
  visibility: 1,
  createdAt: 1,
  updatedAt: 1,
} as const;

// BLG-13: the minimum the blog module needs about a linked itinerary.
export interface ItineraryLinkSummary {
  id: string;
  ownerUserId: string;
  title: string;
  visibility: Visibility;
  // GEN-10: hidden by moderation, so it is not shown on public post pages.
  isHidden: boolean;
}

// Exported so the blog reports an itinerary it cannot link in the same way (BLG-13).
export const itineraryNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Itinerary not found',
  });

const dayNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Day not found',
  });

const transportCostNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Transport cost not found',
  });

const activityNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Activity not found',
  });

const budgetEntryNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Budget entry not found',
  });

// ITN-27: unknown, malformed or someone else's booking, said the same way (ACC-11).
const bookingNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Booking not found',
  });

const linkedBookingNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Linked booking not found',
  });

const bookingNotLinkable = (status: BookingStatus) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'BOOKING_NOT_LINKABLE',
    message: `Only a Confirmed or Completed booking can be linked; this one is ${status}`,
  });

const linkLimitReached = () =>
  fieldError(
    'linkedBookings',
    `An itinerary can have at most ${MAX_LINKED_BOOKINGS} linked bookings`,
  );

const bookingAlreadyLinked = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'ALREADY_LINKED',
    message: 'This booking is already linked to the itinerary',
  });

const fieldError = (field: string, message: string) =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    details: { [field]: [message] },
  });

const unknownCountries = (codes: string[]) =>
  fieldError('countryIds', `Unknown country code(s): ${codes.join(', ')}`);

const dayLimitReached = () =>
  fieldError(
    'days',
    `An itinerary can have at most ${MAX_ITINERARY_DAYS} days`,
  );

// What addDay/updateDay need to validate a change before writing it.
interface StoredDayContext {
  _id: Types.ObjectId;
  countryIds: string[];
  days: { _id: Types.ObjectId }[];
}

// What the transport cost routes need to validate a change before writing it.
interface StoredTransportContext {
  _id: Types.ObjectId;
  countryIds: string[];
  days: { _id: Types.ObjectId; cityId: string }[];
  transportCosts: {
    _id: Types.ObjectId;
    fromCityId: string;
    toCityId: string;
    dayId?: Types.ObjectId;
  }[];
}

// Just enough of an activity to find its image files (ITN-12).
interface StoredActivityImages {
  _id?: Types.ObjectId;
  images?: { _id?: Types.ObjectId; storageKey: string }[];
}

// The days as they were just before a removal: enough to find the removed images' files.
interface StoredRemovalContext {
  days: { _id: Types.ObjectId; activities?: StoredActivityImages[] }[];
}

// SCHEMA.md §8.1: both cities of a transport cost must appear in days, and its day (ITN-16)
// must still exist. Every update that changes the days ends with this stage, so a cost
// orphaned by the change (its city left without days, or its day deleted) is removed in
// the same atomic write, whatever concurrent requests did before it. Costs without a dayId
// (seeded before ITN-16) are judged by their cities only.
const pruneOrphanedTransportCosts = {
  $set: {
    transportCosts: {
      $filter: {
        input: { $ifNull: ['$transportCosts', []] },
        as: 'cost',
        cond: {
          $and: [
            { $in: ['$$cost.fromCityId', '$days.cityId'] },
            { $in: ['$$cost.toCityId', '$days.cityId'] },
            {
              $or: [
                { $eq: [{ $ifNull: ['$$cost.dayId', null] }, null] },
                { $in: ['$$cost.dayId', '$days._id'] },
              ],
            },
          ],
        },
      },
    },
  },
};

const imageNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Image not found',
  });

const storageKeysOf = (activities: StoredActivityImages[] = []): string[] =>
  activities.flatMap((activity) =>
    (activity.images ?? []).map((image) => image.storageKey),
  );

const findActivity = (
  days: { activities?: StoredActivityImages[] }[],
  activityId: string,
): StoredActivityImages | undefined =>
  days
    .flatMap((day) => day.activities ?? [])
    .find((activity) => activity._id?.toString() === activityId);

const toResponse = (itinerary: StoredItinerary): ItineraryResponse => ({
  id: itinerary._id.toString(),
  title: itinerary.title,
  countryIds: itinerary.countryIds,
  startDate: itinerary.startDate,
  visibility: itinerary.visibility,
  createdAt: itinerary.createdAt,
  updatedAt: itinerary.updatedAt,
});

// ITN-03: one row of the "my itineraries" list.
export interface ItinerarySummary {
  id: string;
  title: string;
  countryIds: string[];
  startDate: string;
  dayCount: number;
  visibility: Visibility;
  updatedAt: Date;
}

interface StoredSummary extends Omit<ItinerarySummary, 'id'> {
  _id: Types.ObjectId;
}

export interface ImageView {
  id: string;
  url: string;
  mimeType: ImageMimeType;
  sizeBytes: number;
  uploadedAt: Date;
}

export interface ActivityView {
  id: string;
  title: string;
  description: string | null;
  attractionId: string | null;
  startTime: string | null;
  cost: CurrencyAmount | null;
  images: ImageView[];
}

export interface BudgetEntryView {
  id: string;
  category: BudgetCategory;
  description: string | null;
  amountMinor: number;
  currency: string;
}

export interface ItineraryDayView {
  id: string;
  dayNumber: number;
  date: string;
  cityId: string;
  notes: string | null;
  activities: ActivityView[];
  budgetEntries: BudgetEntryView[];
}

export interface CurrencyAmount {
  currency: string;
  amountMinor: number;
}

// ITN-09: a run of consecutive days spent in the same city (SCHEMA.md §8.1).
// Budget entries may use different currencies and are not converted here, so the
// subtotal is one amount per currency.
export interface CityGroup {
  cityId: string;
  fromDay: number;
  toDay: number;
  dayCount: number;
  budgetSubtotals: CurrencyAmount[];
}

// ITN-25: hotels free for a city group's dates, with the dates searched.
export interface ItineraryGroupHotels extends Paginated<HotelSearchResult> {
  cityId: string;
  fromDay: number;
  toDay: number;
  checkInDate: string;
  checkOutDate: string;
}

// ITN-26: the search that was run, then FLT-11's own result unchanged (a page for ONE_WAY,
// { outbound, return } for ROUND_TRIP).
export interface ItineraryFlightSearch {
  tripType: ItineraryFlightTripType;
  cityId: string;
  originAirportId: string;
  destinationAirportId: string;
  departureDate: string;
  returnDate: string | null;
  results: Paginated<FlightSearchResult> | RoundTripFlightSearchResult;
}

export interface TransportCostView {
  id: string;
  fromCityId: string;
  toCityId: string;
  dayId: string | null;
  mode: TransportMode | null;
  description: string | null;
  amountMinor: number;
  currency: string;
}

export interface ClonedFromView {
  itineraryId: string;
  authorUserId: string;
  authorName: string;
  title: string;
  clonedAt: Date;
}

// ITN-03: everything the owner sees when opening an itinerary.
export interface ItineraryDetail {
  id: string;
  title: string;
  description: string | null;
  countryIds: string[];
  startDate: string;
  visibility: Visibility;
  publishedAt: Date | null;
  displayCurrency: string;
  days: ItineraryDayView[];
  cityGroups: CityGroup[];
  transportCosts: TransportCostView[];
  clonedFrom: ClonedFromView | null;
  createdAt: Date;
  updatedAt: Date;
}

type StoredDetail = Itinerary & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

// Day numbers and dates come from the array position; they are never stored.
const addDaysToDate = (date: string, days: number): string => {
  const shifted = new Date(`${date}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
};

// storageKey is internal to StorageService and never leaves the API.
const toImageView = (image: Image): ImageView => ({
  id: image._id.toString(),
  url: image.url,
  mimeType: image.mimeType,
  sizeBytes: image.sizeBytes,
  uploadedAt: image.uploadedAt,
});

const toActivityView = (activity: Activity): ActivityView => ({
  id: activity._id.toString(),
  title: activity.title,
  description: activity.description ?? null,
  attractionId: activity.attractionId ?? null,
  startTime: activity.startTime ?? null,
  cost: activity.cost
    ? {
        amountMinor: activity.cost.amountMinor,
        currency: activity.cost.currency,
      }
    : null,
  images: (activity.images ?? []).map(toImageView),
});

const toBudgetEntryView = (entry: BudgetEntry): BudgetEntryView => ({
  id: entry._id.toString(),
  category: entry.category,
  description: entry.description ?? null,
  amountMinor: entry.amountMinor,
  currency: entry.currency,
});

const toDayView = (
  day: ItineraryDay,
  index: number,
  startDate: string,
): ItineraryDayView => ({
  id: day._id.toString(),
  dayNumber: index + 1,
  date: addDaysToDate(startDate, index),
  cityId: day.cityId,
  notes: day.notes ?? null,
  activities: (day.activities ?? []).map(toActivityView),
  budgetEntries: (day.budgetEntries ?? []).map(toBudgetEntryView),
});

// The days' budget entries and activity costs (ITN-10) count; transport costs sit
// between cities, so they don't. Currencies are listed alphabetically so the order is stable.
const sumByCurrency = (days: ItineraryDayView[]): CurrencyAmount[] => {
  const totals = new Map<string, number>();
  const amounts: CurrencyAmount[] = days.flatMap((day) => [
    ...day.budgetEntries,
    ...day.activities.flatMap((activity) =>
      activity.cost ? [activity.cost] : [],
    ),
  ]);
  for (const amount of amounts) {
    totals.set(
      amount.currency,
      (totals.get(amount.currency) ?? 0) + amount.amountMinor,
    );
  }
  return [...totals.keys()]
    .sort()
    .map((currency) => ({ currency, amountMinor: totals.get(currency)! }));
};

const toCityGroups = (days: ItineraryDayView[]): CityGroup[] => {
  const runs: ItineraryDayView[][] = [];
  for (const day of days) {
    const last = runs[runs.length - 1];
    if (last && last[0].cityId === day.cityId) {
      last.push(day);
    } else {
      runs.push([day]);
    }
  }
  return runs.map((run) => ({
    cityId: run[0].cityId,
    fromDay: run[0].dayNumber,
    toDay: run[run.length - 1].dayNumber,
    dayCount: run.length,
    budgetSubtotals: sumByCurrency(run),
  }));
};

const toTransportCostView = (cost: TransportCost): TransportCostView => ({
  id: cost._id.toString(),
  fromCityId: cost.fromCityId,
  toCityId: cost.toCityId,
  dayId: cost.dayId ? cost.dayId.toString() : null,
  mode: cost.mode ?? null,
  description: cost.description ?? null,
  amountMinor: cost.amountMinor,
  currency: cost.currency,
});

const toClonedFromView = (source: ClonedFrom): ClonedFromView => ({
  itineraryId: source.itineraryId.toString(),
  authorUserId: source.authorUserId.toString(),
  authorName: source.authorName,
  title: source.title,
  clonedAt: source.clonedAt,
});

// ITN-27: the budget line a linked booking feeds. A hotel is accommodation; a flight is the trip
// to or between cities (not LOCAL_TRANSPORT, which is getting around inside one).
export type LinkedBookingCategory = 'ACCOMMODATION' | 'TRANSPORT';

// ITN-27: a booking linked to the itinerary, as its owner sees it (status and refund live).
export interface LinkedBookingView {
  id: string; // the link's id (DELETE /api/itineraries/:id/bookings/:linkId)
  bookingType: LinkedBookingType;
  bookingId: string;
  bookingReference: string | null;
  status: BookingStatus;
  label: string;
  date: string;
  // The itinerary day on that date; null once the days no longer cover it (then not counted).
  dayId: string | null;
  category: LinkedBookingCategory;
  totalMinor: number;
  refundDueMinor: number | null;
  // What the booking adds to its day's city-group budget (see countedAmount).
  countedMinor: number;
  currency: string;
  linkedAt: Date;
}

// ITN-03 + ITN-27: what the owner gets; the public view (ITN-21) never has linkedBookings.
export interface OwnerItineraryDetail extends ItineraryDetail {
  linkedBookings: LinkedBookingView[];
}

/**
 * ITN-27: how much a linked booking adds to the budget: what the traveler actually spent on it,
 * net of refunds (in minor units of booking.currency): Confirmed / Completed → the full total;
 * Cancelled → what was kept (totalMinor - refundDueMinor), never below 0, and 0 when the refund
 * is unknown (refundDueMinor null); any other status (only reachable if the data changed under
 * us, since only Confirmed / Completed bookings can be linked) → 0.
 */
export const countedAmount = (booking: LinkableBooking): number => {
  switch (booking.status) {
    case BookingStatus.CONFIRMED:
    case BookingStatus.COMPLETED:
      return booking.totalMinor;
    case BookingStatus.CANCELLED:
      return booking.refundDueMinor === null
        ? 0
        : Math.max(0, booking.totalMinor - booking.refundDueMinor);
    default:
      return 0;
  }
};

// Adds amounts into per-currency totals, currencies listed alphabetically (as sumByCurrency).
const addAmounts = (
  base: CurrencyAmount[],
  more: CurrencyAmount[],
): CurrencyAmount[] => {
  const totals = new Map<string, number>();
  for (const amount of [...base, ...more]) {
    totals.set(
      amount.currency,
      (totals.get(amount.currency) ?? 0) + amount.amountMinor,
    );
  }
  return [...totals.keys()]
    .sort()
    .map((currency) => ({ currency, amountMinor: totals.get(currency)! }));
};

const toLinkedBookingView = (
  link: LinkedBooking,
  booking: LinkableBooking,
  dayIdByDate: Map<string, string>,
): LinkedBookingView => ({
  id: link._id.toString(),
  bookingType: link.bookingType,
  bookingId: booking.id,
  bookingReference: booking.bookingReference,
  status: booking.status,
  label: booking.label,
  date: booking.date,
  dayId: dayIdByDate.get(booking.date) ?? null,
  category:
    link.bookingType === LinkedBookingType.HOTEL
      ? 'ACCOMMODATION'
      : 'TRANSPORT',
  totalMinor: booking.totalMinor,
  refundDueMinor: booking.refundDueMinor,
  countedMinor: countedAmount(booking),
  currency: booking.currency,
  linkedAt: link.linkedAt,
});

// ITN-27: the linked bookings join the owner's view; each placed one adds to the budget subtotal
// of the city group its day is in (ITN-09/14), beside that group's entries and activity costs.
export const withLinkedBookings = (
  detail: ItineraryDetail,
  links: LinkedBookingView[],
): OwnerItineraryDetail => {
  const dayNumberById = new Map(
    detail.days.map((day) => [day.id, day.dayNumber]),
  );
  return {
    ...detail,
    cityGroups: detail.cityGroups.map((group) => {
      const inGroup = links.filter((link) => {
        const dayNumber = link.dayId ? dayNumberById.get(link.dayId) : null;
        return (
          dayNumber != null &&
          dayNumber >= group.fromDay &&
          dayNumber <= group.toDay
        );
      });
      return inGroup.length === 0
        ? group
        : {
            ...group,
            budgetSubtotals: addAmounts(
              group.budgetSubtotals,
              inGroup.map((link) => ({
                currency: link.currency,
                amountMinor: link.countedMinor,
              })),
            ),
          };
    }),
    linkedBookings: links,
  };
};

export const toDetail = (itinerary: StoredDetail): ItineraryDetail => {
  const days = (itinerary.days ?? []).map((day, index) =>
    toDayView(day, index, itinerary.startDate),
  );
  return {
    id: itinerary._id.toString(),
    title: itinerary.title,
    description: itinerary.description ?? null,
    countryIds: itinerary.countryIds,
    startDate: itinerary.startDate,
    visibility: itinerary.visibility,
    publishedAt: itinerary.publishedAt ?? null,
    displayCurrency: itinerary.displayCurrency,
    days,
    cityGroups: toCityGroups(days),
    transportCosts: (itinerary.transportCosts ?? []).map(toTransportCostView),
    clonedFrom: itinerary.clonedFrom
      ? toClonedFromView(itinerary.clonedFrom)
      : null,
    createdAt: itinerary.createdAt,
    updatedAt: itinerary.updatedAt,
  };
};

@Injectable()
export class ItinerariesService {
  constructor(
    @InjectModel(Itinerary.name)
    private readonly itineraryModel: Model<Itinerary>,
    private readonly referenceDataService: ReferenceDataService,
    private readonly imageUploadService: ImageUploadService,
    private readonly storageService: StorageService,
    private readonly hotelsService: HotelsService,
    // ITN-27: the owner's bookings linked to an itinerary, read live.
    private readonly flightBookingsService: FlightBookingsService,
    private readonly hotelBookingsService: HotelBookingsService,
    // ITN-26: the flight search (FLT-11/FLT-12) from an itinerary.
    private readonly flightsService: FlightsService,
  ) {}

  // ITN-27: every owner response goes through here, so all of them show the linked bookings
  // with their current status and refund. The public view and the clone use toDetail alone.
  private async ownerView(
    itinerary: StoredDetail,
  ): Promise<OwnerItineraryDetail> {
    const detail = toDetail(itinerary);
    const links = itinerary.linkedBookings ?? [];
    if (links.length === 0) return { ...detail, linkedBookings: [] };

    const owner = itinerary.ownerUserId.toString();
    const idsOf = (type: LinkedBookingType) =>
      links
        .filter((link) => link.bookingType === type)
        .map((link) => link.bookingId.toString());
    const [flights, hotels] = await Promise.all([
      this.flightBookingsService.findForItinerary(
        owner,
        idsOf(LinkedBookingType.FLIGHT),
      ),
      this.hotelBookingsService.findForItinerary(
        owner,
        idsOf(LinkedBookingType.HOTEL),
      ),
    ]);
    const found = new Map<string, LinkableBooking>([
      ...flights.map((b) => [`FLIGHT:${b.id}`, b] as const),
      ...hotels.map((b) => [`HOTEL:${b.id}`, b] as const),
    ]);
    const dayIdByDate = new Map(detail.days.map((day) => [day.date, day.id]));

    // A booking that no longer exists is left out.
    const views = links.flatMap((link) => {
      const booking = found.get(`${link.bookingType}:${link.bookingId}`);
      return booking ? [toLinkedBookingView(link, booking, dayIdByDate)] : [];
    });
    return withLinkedBookings(detail, views);
  }

  private findLinkableBooking(
    ownerUserId: string,
    dto: LinkItineraryBookingDto,
  ): Promise<LinkableBooking[]> {
    return dto.bookingType === LinkedBookingType.FLIGHT
      ? this.flightBookingsService.findForItinerary(ownerUserId, [
          dto.bookingId,
        ])
      : this.hotelBookingsService.findForItinerary(ownerUserId, [
          dto.bookingId,
        ]);
  }

  /**
   * ITN-27: links one of the owner's Confirmed or Completed bookings to the itinerary, on the day
   * whose date is the booking's (flight: outbound local departure date; hotel: check-in date).
   * One conditional $push: the day must still be at that date, the booking not yet linked and the
   * list not full, so two requests at once link it once.
   */
  async linkBooking(
    ownerUserId: string,
    id: string,
    dto: LinkItineraryBookingDto,
  ): Promise<OwnerItineraryDetail> {
    if (!isValidObjectId(id)) throw itineraryNotFound();
    const itinerary = await this.itineraryModel
      .findOne({ _id: id, ownerUserId })
      .select({ startDate: 1, 'days._id': 1, linkedBookings: 1 })
      .lean<{
        startDate: string;
        days: { _id: Types.ObjectId }[];
        linkedBookings?: LinkedBooking[];
      }>()
      .exec();
    if (!itinerary) throw itineraryNotFound();

    const [booking] = await this.findLinkableBooking(ownerUserId, dto);
    if (!booking) throw bookingNotFound();
    if (!LINKABLE_BOOKING_STATUSES.includes(booking.status)) {
      throw bookingNotLinkable(booking.status);
    }
    const bookingId = new Types.ObjectId(dto.bookingId);
    const links = itinerary.linkedBookings ?? [];
    if (links.some((link) => link.bookingId.equals(bookingId))) {
      throw bookingAlreadyLinked();
    }
    if (links.length >= MAX_LINKED_BOOKINGS) throw linkLimitReached();

    const dayIndex = itinerary.days.findIndex(
      (_, index) => addDaysToDate(itinerary.startDate, index) === booking.date,
    );
    if (dayIndex === -1) {
      throw fieldError(
        'bookingId',
        `This booking's date, ${booking.date}, is not a day of the itinerary`,
      );
    }

    const updated = await this.itineraryModel
      .findOneAndUpdate(
        {
          _id: id,
          ownerUserId,
          startDate: itinerary.startDate,
          [`days.${dayIndex}._id`]: itinerary.days[dayIndex]._id,
          'linkedBookings.bookingId': { $ne: bookingId },
          [`linkedBookings.${MAX_LINKED_BOOKINGS - 1}`]: { $exists: false },
        },
        {
          $push: {
            linkedBookings: {
              _id: new Types.ObjectId(),
              bookingType: dto.bookingType,
              bookingId,
              linkedAt: new Date(),
            },
          },
        },
        { returnDocument: 'after' },
      )
      .lean<StoredDetail>()
      .exec();
    if (updated) return this.ownerView(updated);

    // Nothing matched: the itinerary is gone, the booking was just linked, the list filled up,
    // or the days moved meanwhile.
    const now = await this.itineraryModel
      .findOne({ _id: id, ownerUserId })
      .select({ linkedBookings: 1 })
      .lean<{ linkedBookings?: LinkedBooking[] }>()
      .exec();
    if (!now) throw itineraryNotFound();
    const nowLinks = now.linkedBookings ?? [];
    if (nowLinks.some((link) => link.bookingId.equals(bookingId))) {
      throw bookingAlreadyLinked();
    }
    if (nowLinks.length >= MAX_LINKED_BOOKINGS) throw linkLimitReached();
    throw fieldError(
      'bookingId',
      'The itinerary days changed; please try again',
    );
  }

  // ITN-27: removes a link (the booking itself is untouched). Returns the itinerary.
  async unlinkBooking(
    ownerUserId: string,
    id: string,
    linkId: string,
  ): Promise<OwnerItineraryDetail> {
    if (!isValidObjectId(id)) throw itineraryNotFound();
    if (!isValidObjectId(linkId)) throw linkedBookingNotFound();
    const updated = await this.itineraryModel
      .findOneAndUpdate(
        { _id: id, ownerUserId, 'linkedBookings._id': linkId },
        { $pull: { linkedBookings: { _id: new Types.ObjectId(linkId) } } },
        { returnDocument: 'after' },
      )
      .lean<StoredDetail>()
      .exec();
    if (updated) return this.ownerView(updated);
    const exists = await this.itineraryModel
      .exists({ _id: id, ownerUserId })
      .exec();
    throw exists ? linkedBookingNotFound() : itineraryNotFound();
  }

  // GEN-10 / SCHEMA §9: set by the administration module, which closes the OPEN reports on
  // itineraries deleted by their owner. Unset (no administration module), nothing to close.
  private contentRemoved: ContentRemovedHandler | null = null;

  onContentRemoved(handler: ContentRemovedHandler): void {
    this.contentRemoved = handler;
  }

  // SCHEMA.md §10.2: removing an image subdocument also deletes its stored file. Best
  // effort, as in HotelsService: the database is the source of truth, so a file that
  // cannot be deleted never fails the request.
  private async deleteStoredFiles(storageKeys: string[]): Promise<void> {
    await Promise.allSettled(
      storageKeys.map((storageKey) => this.storageService.delete(storageKey)),
    );
  }

  // ITN-01. visibility defaults to PRIVATE in the schema.
  async create(
    ownerUserId: string,
    dto: CreateItineraryDto,
  ): Promise<ItineraryResponse> {
    await this.assertCountriesExist(dto.countryIds);

    const itinerary = await this.itineraryModel.create({
      ownerUserId,
      title: dto.title,
      countryIds: dto.countryIds,
      startDate: dto.startDate,
    });
    return toResponse(itinerary as unknown as StoredItinerary);
  }

  // ITN-01. Another user's itinerary is reported as not found, so its existence is not revealed.
  async update(
    ownerUserId: string,
    id: string,
    dto: UpdateItineraryDto,
  ): Promise<ItineraryResponse> {
    if (!isValidObjectId(id)) throw itineraryNotFound();
    if (dto.countryIds !== undefined) {
      await this.assertCountriesExist(dto.countryIds);
      await this.assertDaysStayInCountries(ownerUserId, id, dto.countryIds);
    }

    const fields: Partial<
      Pick<Itinerary, 'title' | 'countryIds' | 'startDate' | 'visibility'>
    > = {};
    if (dto.title !== undefined) fields.title = dto.title;
    if (dto.countryIds !== undefined) fields.countryIds = dto.countryIds;
    if (dto.startDate !== undefined) fields.startDate = dto.startDate;
    if (dto.visibility !== undefined) fields.visibility = dto.visibility;

    const updated = await this.itineraryModel
      .findOneAndUpdate(
        { _id: id, ownerUserId },
        { $set: fields },
        { returnDocument: 'after', runValidators: true },
      )
      .select({ ...RESPONSE_FIELDS, publishedAt: 1 })
      .lean<StoredItinerary & { publishedAt: Date | null }>()
      .exec();
    if (!updated) throw itineraryNotFound();

    // ITN-20: publishedAt is set the first time the itinerary becomes PUBLIC and kept after.
    // A separate write, because a pipeline update ($ifNull) skips the schema validators and
    // reads "$..." strings as field paths. The publishedAt: null filter makes it set-once,
    // and timestamps: false keeps the updatedAt already returned.
    if (updated.visibility === Visibility.PUBLIC && !updated.publishedAt) {
      await this.itineraryModel
        .updateOne(
          { _id: id, ownerUserId, publishedAt: null },
          { $set: { publishedAt: new Date() } },
          { timestamps: false },
        )
        .exec();
    }
    return toResponse(updated);
  }

  // ITN-03: the caller's itineraries, most recently updated first.
  // aggregate does not cast, so the owner id is converted here; $size counts days
  // without loading them.
  async listMine(
    ownerUserId: string,
    { page, limit }: { page: number; limit: number },
  ): Promise<Paginated<ItinerarySummary>> {
    const [rows, total] = await Promise.all([
      this.itineraryModel
        .aggregate<StoredSummary>([
          { $match: { ownerUserId: new Types.ObjectId(ownerUserId) } },
          { $sort: { updatedAt: -1, _id: -1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
          {
            $project: {
              title: 1,
              countryIds: 1,
              startDate: 1,
              dayCount: { $size: '$days' },
              visibility: 1,
              updatedAt: 1,
            },
          },
        ])
        .exec(),
      this.itineraryModel.countDocuments({ ownerUserId }).exec(),
    ]);

    return {
      items: rows.map((row) => ({
        id: row._id.toString(),
        title: row.title,
        countryIds: row.countryIds,
        startDate: row.startDate,
        dayCount: row.dayCount,
        visibility: row.visibility,
        updatedAt: row.updatedAt,
      })),
      page,
      limit,
      total,
    };
  }

  // ITN-03: owner only. Other users' public itineraries are opened through ITN-21.
  async getById(ownerUserId: string, id: string): Promise<OwnerItineraryDetail> {
    if (!isValidObjectId(id)) throw itineraryNotFound();
    const itinerary = await this.itineraryModel
      .findOne({ _id: id, ownerUserId })
      .lean<StoredDetail>()
      .exec();
    if (!itinerary) throw itineraryNotFound();
    return this.ownerView(itinerary);
  }

  // ITN-25: owner only. Reuses the hotel search (HTL-11) for the picked city group:
  // check-in is the date of its first day, check-out the day after its last day.
  async searchGroupHotels(
    ownerUserId: string,
    id: string,
    query: SearchItineraryHotelsQueryDto,
  ): Promise<ItineraryGroupHotels> {
    const itinerary = await this.getById(ownerUserId, id);
    const group = itinerary.cityGroups.find(
      (candidate) => candidate.fromDay === query.fromDay,
    );
    if (!group) {
      throw fieldError('fromDay', 'No city group starts on this day');
    }
    const lastDay = itinerary.days[group.toDay - 1];
    const checkInDate = itinerary.days[group.fromDay - 1].date;
    const checkOutDate = addDaysToDate(lastDay.date, 1);
    const results = await this.hotelsService.searchHotels({
      cityId: group.cityId,
      checkInDate,
      checkOutDate,
      guests: query.guests,
      rooms: query.rooms,
      page: query.page,
      limit: query.limit,
    });
    return {
      cityId: group.cityId,
      fromDay: group.fromDay,
      toDay: group.toDay,
      checkInDate,
      checkOutDate,
      ...results,
    };
  }

  // ITN-26: owner only. Reuses the flight search (FLT-11/FLT-12) from the user's origin to an
  // airport of the first day's city. The return leg reverses that route. Outbound and return
  // dates default to the first and last days respectively. Results are sorted by departure time.
  async searchFlights(
    ownerUserId: string,
    id: string,
    query: SearchItineraryFlightsQueryDto,
  ): Promise<ItineraryFlightSearch> {
    if (!isValidObjectId(id)) throw itineraryNotFound();
    const itinerary = await this.itineraryModel
      .findOne({ _id: id, ownerUserId })
      .select({ _id: 0, startDate: 1, 'days.cityId': 1 })
      .lean<{ startDate: string; days?: { cityId: string }[] }>()
      .exec();
    if (!itinerary) throw itineraryNotFound();

    const days = itinerary.days ?? [];
    const [firstDay] = days;
    if (!firstDay) {
      throw fieldError(
        'days',
        "Add a day first: the destination comes from the first day's city.",
      );
    }
    const roundTrip = query.tripType === ItineraryFlightTripType.ROUND_TRIP;
    if (!roundTrip && query.returnDate !== undefined) {
      throw fieldError('returnDate', 'returnDate is only for a ROUND_TRIP search');
    }

    const { cityId } = firstDay;
    const destinationAirportId = await this.destinationAirportFor(
      cityId,
      query.destinationAirportId,
    );
    const departureDate = query.departureDate ?? itinerary.startDate;
    const returnDate = roundTrip
      ? (query.returnDate ?? addDaysToDate(itinerary.startDate, days.length - 1))
      : undefined;
    // FLT-12(a); the FLT-11 query DTO checks this for /api/flights/search, but its service does not.
    if (returnDate !== undefined && returnDate < departureDate) {
      if (query.returnDate === undefined) {
        throw fieldError(
          'departureDate',
          `departureDate is after the default return date (${returnDate}). Supply a returnDate on or after departureDate.`,
        );
      }
      throw fieldError('returnDate', 'returnDate must be on or after departureDate');
    }
    if (
      query.destinationAirportId === undefined &&
      query.originAirportId === destinationAirportId
    ) {
      throw fieldError(
        'originAirportId',
        `${destinationAirportId} is the only airport in ${cityId}, the itinerary's first city. Choose a different origin airport.`,
      );
    }

    const results = await this.flightsService.searchFlights({
      originAirportId: query.originAirportId,
      destinationAirportId,
      departureDate,
      ...(returnDate !== undefined && { returnDate }),
      ...(query.cabinClass !== undefined && { cabinClass: query.cabinClass }),
      adults: query.adults,
      children: query.children,
      infants: query.infants,
      page: query.page,
      limit: query.limit,
      sortBy: FlightSearchSortBy.DEPARTURE_TIME,
      sortOrder: SortOrder.ASC,
    });
    return {
      tripType: query.tripType,
      cityId,
      originAirportId: query.originAirportId,
      destinationAirportId,
      departureDate,
      returnDate: returnDate ?? null,
      results,
    };
  }

  // ITN-26: "any airport in the city": the one the user chose, which must be in that city, or
  // the city's only airport. Several airports and none chosen, or no airport, is a 400.
  private async destinationAirportFor(
    cityId: string,
    chosen: string | undefined,
  ): Promise<string> {
    const codes = (await this.referenceDataService.findAllAirports({ cityId })).map(
      (airport) => airport.iataCode,
    );
    if (codes.length === 0) {
      throw fieldError('destinationAirportId', `${cityId} has no airport in the airport list`);
    }
    if (chosen !== undefined) {
      if (!codes.includes(chosen)) {
        throw fieldError(
          'destinationAirportId',
          `${chosen} is not an airport of ${cityId}; choose one of ${codes.join(', ')}`,
        );
      }
      return chosen;
    }
    if (codes.length > 1) {
      throw fieldError(
        'destinationAirportId',
        `${cityId} has several airports; choose one of ${codes.join(', ')}`,
      );
    }
    return codes[0];
  }

  // ITN-28: the owner's itinerary as a PDF, with city and country names resolved. It goes
  // through getById, so the ownership and not-found rules are exactly those of ITN-03.
  async exportPdf(
    ownerUserId: string,
    id: string,
  ): Promise<{ fileName: string; pdf: Buffer }> {
    const itinerary = await this.getById(ownerUserId, id);
    const cityIds = [
      ...itinerary.days.map((day) => day.cityId),
      ...itinerary.transportCosts.flatMap((cost) => [
        cost.fromCityId,
        cost.toCityId,
      ]),
    ];
    const [cities, countries] = await Promise.all([
      this.referenceDataService.findCityNamesByIds([...new Set(cityIds)]),
      this.referenceDataService.findCountryNamesByIds(itinerary.countryIds),
    ]);
    const content = buildItineraryPdfContent(
      itinerary,
      { cities, countries },
      new Date(),
    );
    return {
      fileName: pdfFileName(itinerary.title),
      pdf: await renderItineraryPdf(content),
    };
  }

  // BLG-13: what the blog needs to decide whether an itinerary can be linked from a post
  // and shown on its public page. Null for a malformed or unknown id. The caller applies the
  // visibility rules (ACC-11, ITN-20) and the owner-status rule (ACC-12).
  async findLinkSummary(id: string): Promise<ItineraryLinkSummary | null> {
    if (!isValidObjectId(id)) return null;
    const itinerary = await this.itineraryModel
      .findById(id)
      .select({
        ownerUserId: 1,
        title: 1,
        visibility: 1,
        'moderation.isHidden': 1,
      })
      .lean<{
        _id: Types.ObjectId;
        ownerUserId: Types.ObjectId;
        title: string;
        visibility: Visibility;
        moderation?: { isHidden?: boolean };
      }>()
      .exec();
    if (!itinerary) return null;
    return {
      id: itinerary._id.toString(),
      ownerUserId: itinerary.ownerUserId.toString(),
      title: itinerary.title,
      visibility: itinerary.visibility,
      isHidden: itinerary.moderation?.isHidden ?? false,
    };
  }

  // GEN-09 / GEN-10: moderation entry points for the administration module.
  async findForModeration(id: string): Promise<ModerationTarget | null> {
    if (!isValidObjectId(id)) return null;
    const itinerary = await this.itineraryModel
      .findById(id, {
        ownerUserId: 1,
        title: 1,
        visibility: 1,
        'moderation.isHidden': 1,
      })
      .lean<{
        _id: Types.ObjectId;
        ownerUserId: Types.ObjectId;
        title: string;
        visibility: Visibility;
        moderation?: { isHidden?: boolean };
      }>()
      .exec();
    if (!itinerary) return null;
    const isHidden = itinerary.moderation?.isHidden ?? false;
    return {
      id: itinerary._id,
      ownerId: itinerary.ownerUserId,
      excerpt: itinerary.title,
      isHidden,
      // Only a PUBLIC itinerary can be seen by other users, so only that one can be reported.
      isReportable: !isHidden && itinerary.visibility === Visibility.PUBLIC,
      // ACC-11: a private itinerary is its owner's alone; admins may not act on it.
      isPrivate: itinerary.visibility === Visibility.PRIVATE,
    };
  }

  async hideForModeration(
    id: string,
    { adminId, reason }: ModerationHideInput,
    session: ClientSession,
  ): Promise<boolean> {
    const result = await this.itineraryModel
      .updateOne(
        // ACC-11: never a private itinerary, even if it turned private after it was looked up.
        {
          _id: id,
          visibility: Visibility.PUBLIC,
          'moderation.isHidden': { $ne: true },
        },
        {
          $set: {
            'moderation.isHidden': true,
            'moderation.hiddenAt': new Date(),
            'moderation.hiddenBy': new Types.ObjectId(adminId),
            'moderation.reason': reason ?? null,
          },
        },
        { session },
      )
      .exec();
    return result.modifiedCount > 0;
  }

  // Same hard delete as remove(); the activity image files go after the commit. ACC-11: never a
  // private itinerary, even if it turned private after it was looked up.
  async removeForModeration(
    id: string,
    session: ClientSession,
  ): Promise<ModerationDeleteResult | null> {
    const deleted = await this.itineraryModel
      .findOneAndDelete({ _id: id, visibility: Visibility.PUBLIC }, { session })
      .select({ 'days.activities.images.storageKey': 1 })
      .lean<{ days?: { activities?: StoredActivityImages[] }[] }>()
      .exec();
    if (!deleted) return null;
    const keys = (deleted.days ?? []).flatMap((day) =>
      storageKeysOf(day.activities),
    );
    return { afterCommit: () => this.deleteStoredFiles(keys) };
  }

  // ITN-01: a hard delete (SCHEMA.md §10.2). Clones are separate documents with their
  // own clonedFrom snapshot and copied images, so they are left as they are.
  // SCHEMA §9 / GEN-10: the itinerary's OPEN reports are resolved in the same transaction.
  async remove(ownerUserId: string, id: string): Promise<void> {
    if (!isValidObjectId(id)) throw itineraryNotFound();
    const deleteOwned = (session?: ClientSession) =>
      this.itineraryModel
        .findOneAndDelete(
          { _id: id, ownerUserId },
          ...(session ? [{ session }] : []),
        )
        .select({ 'days.activities.images.storageKey': 1 })
        .lean<{
          _id: Types.ObjectId;
          days?: { activities?: StoredActivityImages[] }[];
        }>()
        .exec();

    const handler = this.contentRemoved;
    const deleted = handler
      ? await withTransaction(this.itineraryModel.db, async (session) => {
          const removed = await deleteOwned(session);
          if (removed) {
            await handler([{ type: 'ITINERARY', ids: [removed._id] }], session);
          }
          return removed;
        })
      : await deleteOwned();
    if (!deleted) throw itineraryNotFound();
    await this.deleteStoredFiles(
      (deleted.days ?? []).flatMap((day) => storageKeysOf(day.activities)),
    );
  }

  // ITN-05: appends a day. The $expr filter re-checks the limit at write time, so two
  // requests racing for the last slot cannot both succeed.
  async addDay(
    ownerUserId: string,
    id: string,
    dto: AddItineraryDayDto,
  ): Promise<OwnerItineraryDetail> {
    const itinerary = await this.findDayContext(ownerUserId, id);
    await this.assertCityAllowed(dto.cityId, itinerary.countryIds);
    if (itinerary.days.length >= MAX_ITINERARY_DAYS) throw dayLimitReached();

    const updated = await this.itineraryModel
      .findOneAndUpdate(
        {
          _id: id,
          ownerUserId,
          $expr: { $lt: [{ $size: '$days' }, MAX_ITINERARY_DAYS] },
        },
        {
          $push: {
            days: {
              _id: new Types.ObjectId(),
              cityId: dto.cityId,
              notes: dto.notes || null,
              activities: [],
              budgetEntries: [],
            },
          },
        },
        { returnDocument: 'after', runValidators: true },
      )
      .lean<StoredDetail>()
      .exec();
    if (!updated) {
      // Either another request filled the last day, or the itinerary was deleted meanwhile.
      const stillThere = await this.itineraryModel
        .exists({ _id: id, ownerUserId })
        .exec();
      throw stillThere ? dayLimitReached() : itineraryNotFound();
    }
    return this.ownerView(updated);
  }

  // ITN-05: changes a day's city and/or notes; an empty notes string clears them. A pipeline
  // update, so moving the last day out of a city also drops the transport costs that pointed
  // at it (SCHEMA.md §8.1) in the same write. Values are wrapped in $literal so user text is
  // never read as an expression.
  async updateDay(
    ownerUserId: string,
    id: string,
    dayId: string,
    dto: UpdateItineraryDayDto,
  ): Promise<OwnerItineraryDetail> {
    if (!isValidObjectId(dayId)) throw dayNotFound();
    const itinerary = await this.findDayContext(ownerUserId, id);
    if (!itinerary.days.some((day) => day._id.toString() === dayId)) {
      throw dayNotFound();
    }
    if (dto.cityId !== undefined) {
      await this.assertCityAllowed(dto.cityId, itinerary.countryIds);
    }

    const dayObjectId = new Types.ObjectId(dayId);
    const changes: Record<string, { $literal: string | null }> = {};
    if (dto.cityId !== undefined) changes.cityId = { $literal: dto.cityId };
    if (dto.notes !== undefined)
      changes.notes = { $literal: dto.notes || null };

    // Pipeline updates skip schema validators: the city is checked above and the notes by
    // the DTO.
    const updated = await this.itineraryModel
      .findOneAndUpdate(
        { _id: id, ownerUserId, 'days._id': dayObjectId },
        [
          {
            $set: {
              days: {
                $map: {
                  input: '$days',
                  as: 'day',
                  in: {
                    $cond: [
                      { $eq: ['$$day._id', dayObjectId] },
                      { $mergeObjects: ['$$day', changes] },
                      '$$day',
                    ],
                  },
                },
              },
            },
          },
          pruneOrphanedTransportCosts,
        ],
        { returnDocument: 'after', updatePipeline: true },
      )
      .lean<StoredDetail>()
      .exec();
    // The day or itinerary was removed between the check and the write.
    if (!updated) throw dayNotFound();
    return this.ownerView(updated);
  }

  // ITN-07: numbers, dates and budget totals are derived from the remaining days, so
  // removing the day is enough. One atomic pipeline update removes the day and any
  // transport cost to or from a city left without days (SCHEMA.md §8.1), judged on the
  // document as it is at write time. It returns the document as it was just before, so the
  // image files deleted are exactly the removed day's, including any attached a moment earlier.
  async removeDay(
    ownerUserId: string,
    id: string,
    dayId: string,
  ): Promise<OwnerItineraryDetail> {
    if (!isValidObjectId(dayId)) throw dayNotFound();
    if (!isValidObjectId(id)) throw itineraryNotFound();
    const dayObjectId = new Types.ObjectId(dayId);

    const before = await this.itineraryModel
      .findOneAndUpdate(
        { _id: id, ownerUserId, 'days._id': dayObjectId },
        [
          {
            $set: {
              days: {
                $filter: {
                  input: '$days',
                  as: 'day',
                  cond: { $ne: ['$$day._id', dayObjectId] },
                },
              },
            },
          },
          pruneOrphanedTransportCosts,
        ],
        { returnDocument: 'before', updatePipeline: true },
      )
      .select({ 'days._id': 1, 'days.activities.images.storageKey': 1 })
      .lean<StoredRemovalContext>()
      .exec();
    if (!before) {
      const owned = await this.itineraryModel
        .exists({ _id: id, ownerUserId })
        .exec();
      throw owned ? dayNotFound() : itineraryNotFound();
    }

    const removedDay = before.days.find((day) => day._id.toString() === dayId);
    await this.deleteStoredFiles(storageKeysOf(removedDay?.activities));
    return this.getById(ownerUserId, id);
  }

  // ITN-08: rebuilds days in the given order inside one pipeline update. The filter only
  // matches if dayIds is still exactly the stored set of days, so a day added or removed
  // concurrently makes the request fail instead of being lost; and because the stored
  // days themselves are reordered, a concurrent edit to a day is kept.
  async reorderDays(
    ownerUserId: string,
    id: string,
    dto: ReorderItineraryDaysDto,
  ): Promise<OwnerItineraryDetail> {
    if (!isValidObjectId(id)) throw itineraryNotFound();
    const dayIds = dto.dayIds.map((dayId) => new Types.ObjectId(dayId));

    const updated = await this.itineraryModel
      .findOneAndUpdate(
        {
          _id: id,
          ownerUserId,
          $expr: {
            $and: [
              { $eq: [{ $size: '$days' }, dayIds.length] },
              { $setEquals: ['$days._id', dayIds] },
            ],
          },
        },
        [
          {
            $set: {
              days: {
                $map: {
                  input: dayIds,
                  as: 'dayId',
                  in: {
                    $arrayElemAt: [
                      {
                        $filter: {
                          input: '$days',
                          as: 'day',
                          cond: { $eq: ['$$day._id', '$$dayId'] },
                        },
                      },
                      0,
                    ],
                  },
                },
              },
            },
          },
        ],
        { returnDocument: 'after', updatePipeline: true },
      )
      .lean<StoredDetail>()
      .exec();
    if (updated) return this.ownerView(updated);

    const owned = await this.itineraryModel
      .exists({ _id: id, ownerUserId })
      .exec();
    if (!owned) throw itineraryNotFound();
    throw fieldError(
      'dayIds',
      'dayIds must list every day of the itinerary exactly once',
    );
  }

  // ITN-10: appends an activity to a day. The filter only matches while the day has
  // fewer than MAX_ACTIVITIES_PER_DAY activities (no element at the last allowed
  // index), so the limit holds under concurrent requests.
  async addActivity(
    ownerUserId: string,
    id: string,
    dayId: string,
    dto: CreateActivityDto,
  ): Promise<OwnerItineraryDetail> {
    if (!isValidObjectId(dayId)) throw dayNotFound();
    if (!isValidObjectId(id)) throw itineraryNotFound();
    await this.assertSupportedCostCurrency(dto.cost);
    const dayObjectId = new Types.ObjectId(dayId);

    const updated = await this.itineraryModel
      .findOneAndUpdate(
        {
          _id: id,
          ownerUserId,
          days: {
            $elemMatch: {
              _id: dayObjectId,
              [`activities.${MAX_ACTIVITIES_PER_DAY - 1}`]: { $exists: false },
            },
          },
        },
        {
          $push: {
            'days.$.activities': {
              _id: new Types.ObjectId(),
              title: dto.title,
              description: dto.description || null,
              attractionId: null,
              startTime: dto.startTime ?? null,
              cost: dto.cost
                ? {
                    amountMinor: dto.cost.amountMinor,
                    currency: dto.cost.currency,
                  }
                : null,
              images: [],
            },
          },
        },
        { returnDocument: 'after', runValidators: true },
      )
      .lean<StoredDetail>()
      .exec();
    if (updated) return this.ownerView(updated);

    // Nothing matched: work out whether the itinerary, the day or the limit was the reason.
    const itinerary = await this.itineraryModel
      .findOne({ _id: id, ownerUserId })
      .select({ 'days._id': 1 })
      .lean<{ days: { _id: Types.ObjectId }[] }>()
      .exec();
    if (!itinerary) throw itineraryNotFound();
    if (!itinerary.days.some((day) => day._id.toString() === dayId))
      throw dayNotFound();
    throw fieldError(
      'activities',
      `A day can have at most ${MAX_ACTIVITIES_PER_DAY} activities`,
    );
  }

  // ITN-10: edits an activity wherever it is. Filtering on ownerUserId means another
  // user's activity is simply not found (SCHEMA.md §8.1).
  async updateActivity(
    ownerUserId: string,
    activityId: string,
    dto: UpdateActivityDto,
  ): Promise<OwnerItineraryDetail> {
    if (!isValidObjectId(activityId)) throw activityNotFound();
    await this.assertSupportedCostCurrency(dto.cost);
    const objectId = new Types.ObjectId(activityId);

    const path = (field: string) => `days.$[d].activities.$[a].${field}`;
    const fields: Record<string, unknown> = {};
    if (dto.title !== undefined) fields[path('title')] = dto.title;
    if (dto.description !== undefined)
      fields[path('description')] = dto.description || null;
    if (dto.startTime !== undefined) fields[path('startTime')] = dto.startTime;
    if (dto.cost !== undefined) {
      fields[path('cost')] = dto.cost
        ? { amountMinor: dto.cost.amountMinor, currency: dto.cost.currency }
        : null;
    }

    const updated = await this.itineraryModel
      .findOneAndUpdate(
        { ownerUserId, 'days.activities._id': objectId },
        { $set: fields },
        {
          arrayFilters: [
            { 'd.activities._id': objectId },
            { 'a._id': objectId },
          ],
          returnDocument: 'after',
          runValidators: true,
        },
      )
      .lean<StoredDetail>()
      .exec();
    if (!updated) throw activityNotFound();
    return this.ownerView(updated);
  }

  // ITN-10; ITN-12 also deletes the activity's image files. The pull returns the document
  // as it was just before, so the files deleted are exactly the images removed with the
  // activity, including one attached a moment earlier (SCHEMA.md §10.2).
  async removeActivity(
    ownerUserId: string,
    activityId: string,
  ): Promise<OwnerItineraryDetail> {
    if (!isValidObjectId(activityId)) throw activityNotFound();
    const objectId = new Types.ObjectId(activityId);

    const before = await this.itineraryModel
      .findOneAndUpdate(
        { ownerUserId, 'days.activities._id': objectId },
        { $pull: { 'days.$.activities': { _id: objectId } } },
        { returnDocument: 'before' },
      )
      .select({
        'days.activities._id': 1,
        'days.activities.images.storageKey': 1,
      })
      .lean<{
        _id: Types.ObjectId;
        days: { activities?: StoredActivityImages[] }[];
      }>()
      .exec();
    if (!before) throw activityNotFound();

    const removed = findActivity(before.days, activityId);
    await this.deleteStoredFiles(storageKeysOf(removed ? [removed] : []));
    return this.getById(ownerUserId, before._id.toString());
  }

  // ITN-12: stores the upload through the shared GEN-08 pipeline (type, size and the
  // 5-image limit), then attaches it. The push re-checks the limit, so two uploads at
  // once cannot make a sixth image; if the push does not happen, the file just saved is
  // deleted so no orphan is left on disk.
  async addActivityImage(
    ownerUserId: string,
    activityId: string,
    file: UploadedImageFile | undefined,
  ): Promise<OwnerItineraryDetail> {
    if (!isValidObjectId(activityId)) throw activityNotFound();
    const objectId = new Types.ObjectId(activityId);
    const owned = await this.findOwnedActivityImages(ownerUserId, objectId);

    const saved = await this.imageUploadService.processUpload(
      file,
      owned.images?.length ?? 0,
    );
    const image = { _id: new Types.ObjectId(), ...saved };

    let updated: StoredDetail | null;
    try {
      updated = await this.itineraryModel
        .findOneAndUpdate(
          {
            ownerUserId,
            'days.activities': {
              $elemMatch: {
                _id: objectId,
                [`images.${MAX_IMAGES_PER_ENTITY - 1}`]: { $exists: false },
              },
            },
          },
          { $push: { 'days.$[d].activities.$[a].images': image } },
          {
            arrayFilters: [
              { 'd.activities._id': objectId },
              { 'a._id': objectId },
            ],
            returnDocument: 'after',
            runValidators: true,
          },
        )
        .lean<StoredDetail>()
        .exec();
    } catch (error) {
      await this.deleteStoredFiles([saved.storageKey]);
      throw error;
    }

    if (!updated) {
      await this.deleteStoredFiles([saved.storageKey]);
      const stillThere = await this.itineraryModel
        .exists({ ownerUserId, 'days.activities._id': objectId })
        .exec();
      if (!stillThere) throw activityNotFound();
      throw imageLimitReached(MAX_IMAGES_PER_ENTITY);
    }
    return this.ownerView(updated);
  }

  // ITN-12: detaches one image from that activity and deletes its file.
  async removeActivityImage(
    ownerUserId: string,
    activityId: string,
    imageId: string,
  ): Promise<OwnerItineraryDetail> {
    if (!isValidObjectId(activityId)) throw activityNotFound();
    if (!isValidObjectId(imageId)) throw imageNotFound();
    const objectId = new Types.ObjectId(activityId);
    const imageObjectId = new Types.ObjectId(imageId);

    const owned = await this.findOwnedActivityImages(ownerUserId, objectId);
    const image = (owned.images ?? []).find(
      (stored) => stored._id?.toString() === imageId,
    );
    if (!image) throw imageNotFound();

    const updated = await this.itineraryModel
      .findOneAndUpdate(
        {
          ownerUserId,
          'days.activities': {
            $elemMatch: { _id: objectId, 'images._id': imageObjectId },
          },
        },
        {
          $pull: { 'days.$[d].activities.$[a].images': { _id: imageObjectId } },
        },
        {
          arrayFilters: [
            { 'd.activities._id': objectId },
            { 'a._id': objectId },
          ],
          returnDocument: 'after',
        },
      )
      .lean<StoredDetail>()
      .exec();
    // Another request removed it first, and that request deletes the file.
    if (!updated) throw imageNotFound();
    await this.deleteStoredFiles([image.storageKey]);
    return this.ownerView(updated);
  }

  // The caller's activity with its images' ids and storage keys; 404 otherwise.
  private async findOwnedActivityImages(
    ownerUserId: string,
    activityId: Types.ObjectId,
  ): Promise<StoredActivityImages> {
    const itinerary = await this.itineraryModel
      .findOne({ ownerUserId, 'days.activities._id': activityId })
      .select({
        'days.activities._id': 1,
        'days.activities.images._id': 1,
        'days.activities.images.storageKey': 1,
      })
      .lean<{ days: { activities?: StoredActivityImages[] }[] }>()
      .exec();
    const activity =
      itinerary && findActivity(itinerary.days, activityId.toString());
    if (!activity) throw activityNotFound();
    return activity;
  }

  // ITN-14: appends a budget entry to a day. As for activities, the filter only matches
  // while the day has fewer than MAX_BUDGET_ENTRIES_PER_DAY entries, so the limit holds
  // under concurrent requests. The budget summary (budget-summary.ts) reads the entries
  // straight from the days, so nothing else has to change.
  async addBudgetEntry(
    ownerUserId: string,
    id: string,
    dayId: string,
    dto: CreateBudgetEntryDto,
  ): Promise<OwnerItineraryDetail> {
    if (!isValidObjectId(dayId)) throw dayNotFound();
    if (!isValidObjectId(id)) throw itineraryNotFound();
    await this.assertSupportedCurrency('currency', dto.currency);
    const dayObjectId = new Types.ObjectId(dayId);

    const updated = await this.itineraryModel
      .findOneAndUpdate(
        {
          _id: id,
          ownerUserId,
          days: {
            $elemMatch: {
              _id: dayObjectId,
              [`budgetEntries.${MAX_BUDGET_ENTRIES_PER_DAY - 1}`]: { $exists: false },
            },
          },
        },
        {
          $push: {
            'days.$.budgetEntries': {
              _id: new Types.ObjectId(),
              category: dto.category,
              description: dto.description || null,
              amountMinor: dto.amountMinor,
              currency: dto.currency,
            },
          },
        },
        { returnDocument: 'after', runValidators: true },
      )
      .lean<StoredDetail>()
      .exec();
    if (updated) return this.ownerView(updated);

    // Nothing matched: work out whether the itinerary, the day or the limit was the reason.
    const itinerary = await this.itineraryModel
      .findOne({ _id: id, ownerUserId })
      .select({ 'days._id': 1 })
      .lean<{ days: { _id: Types.ObjectId }[] }>()
      .exec();
    if (!itinerary) throw itineraryNotFound();
    if (!itinerary.days.some((day) => day._id.toString() === dayId))
      throw dayNotFound();
    throw fieldError(
      'budgetEntries',
      `A day can have at most ${MAX_BUDGET_ENTRIES_PER_DAY} budget entries`,
    );
  }

  // ITN-14: edits a budget entry wherever it is; another user's entry is simply not found.
  async updateBudgetEntry(
    ownerUserId: string,
    entryId: string,
    dto: UpdateBudgetEntryDto,
  ): Promise<OwnerItineraryDetail> {
    if (!isValidObjectId(entryId)) throw budgetEntryNotFound();
    if (dto.currency !== undefined) {
      await this.assertSupportedCurrency('currency', dto.currency);
    }
    const objectId = new Types.ObjectId(entryId);

    const path = (field: string) => `days.$[d].budgetEntries.$[b].${field}`;
    const fields: Record<string, unknown> = {};
    if (dto.category !== undefined) fields[path('category')] = dto.category;
    if (dto.amountMinor !== undefined) fields[path('amountMinor')] = dto.amountMinor;
    if (dto.currency !== undefined) fields[path('currency')] = dto.currency;
    if (dto.description !== undefined) {
      fields[path('description')] = dto.description || null;
    }

    const updated = await this.itineraryModel
      .findOneAndUpdate(
        { ownerUserId, 'days.budgetEntries._id': objectId },
        { $set: fields },
        {
          arrayFilters: [
            { 'd.budgetEntries._id': objectId },
            { 'b._id': objectId },
          ],
          returnDocument: 'after',
          runValidators: true,
        },
      )
      .lean<StoredDetail>()
      .exec();
    if (!updated) throw budgetEntryNotFound();
    return this.ownerView(updated);
  }

  // ITN-14: deletes a budget entry (the frontend asks for confirmation first, GEN-03).
  async removeBudgetEntry(
    ownerUserId: string,
    entryId: string,
  ): Promise<OwnerItineraryDetail> {
    if (!isValidObjectId(entryId)) throw budgetEntryNotFound();
    const objectId = new Types.ObjectId(entryId);

    const updated = await this.itineraryModel
      .findOneAndUpdate(
        { ownerUserId, 'days.budgetEntries._id': objectId },
        { $pull: { 'days.$.budgetEntries': { _id: objectId } } },
        { returnDocument: 'after' },
      )
      .lean<StoredDetail>()
      .exec();
    if (!updated) throw budgetEntryNotFound();
    return this.ownerView(updated);
  }

  // GEN-12: amounts must use a supported currency, so budget totals and the conversion to
  // the display currency (ITN-18) can always handle them.
  private async assertSupportedCurrency(field: string, currency: string): Promise<void> {
    if (!(await this.referenceDataService.isSupportedCurrency(currency))) {
      throw fieldError(field, `Unsupported currency: ${currency}`);
    }
  }

  // ITN-16: adds a transport cost on one of the itinerary's days. $push skips the
  // document-level validators, so the cross-field rules are checked here; the write repeats
  // the day in its filter, so a day deleted meanwhile cannot leave the cost dangling.
  async addTransportCost(
    ownerUserId: string,
    id: string,
    dto: CreateTransportCostDto,
  ): Promise<OwnerItineraryDetail> {
    if (!isValidObjectId(id)) throw itineraryNotFound();
    const itinerary = await this.findTransportContext({ _id: id, ownerUserId });
    if (!itinerary) throw itineraryNotFound();
    await this.assertTransportCostValid(itinerary, dto);

    const dayId = new Types.ObjectId(dto.dayId);
    const cost: Record<string, unknown> = {
      _id: new Types.ObjectId(),
      fromCityId: dto.fromCityId,
      toCityId: dto.toCityId,
      dayId,
      amountMinor: dto.amountMinor,
      currency: dto.currency,
    };
    if (dto.mode !== undefined) cost.mode = dto.mode;
    if (dto.description) cost.description = dto.description;

    const updated = await this.itineraryModel
      .findOneAndUpdate(
        {
          _id: id,
          ownerUserId,
          'days._id': dayId,
          'days.cityId': { $all: [dto.fromCityId, dto.toCityId] },
          [`transportCosts.${MAX_TRANSPORT_COSTS - 1}`]: { $exists: false },
        },
        { $push: { transportCosts: cost } },
        { returnDocument: 'after', runValidators: true },
      )
      .lean<StoredDetail>()
      .exec();
    if (updated) return this.ownerView(updated);
    // Nothing matched: the itinerary is gone, it is full, or its days changed meanwhile.
    const now = await this.findTransportContext({ _id: id, ownerUserId });
    if (!now) throw itineraryNotFound();
    if (now.transportCosts.length >= MAX_TRANSPORT_COSTS) {
      throw fieldError(
        'transportCosts',
        `An itinerary can have at most ${MAX_TRANSPORT_COSTS} transport costs`,
      );
    }
    throw fieldError('dayId', 'The itinerary days changed; please try again');
  }

  // ITN-16: edits a transport cost; the merged result is validated as a whole.
  async updateTransportCost(
    ownerUserId: string,
    id: string,
    dto: UpdateTransportCostDto,
  ): Promise<OwnerItineraryDetail> {
    if (!isValidObjectId(id)) throw transportCostNotFound();
    const filter = { 'transportCosts._id': id, ownerUserId };
    const itinerary = await this.findTransportContext(filter);
    const current = itinerary?.transportCosts.find(
      (c) => c._id.toString() === id,
    );
    if (!itinerary || !current) throw transportCostNotFound();

    const merged = {
      fromCityId: dto.fromCityId ?? current.fromCityId,
      toCityId: dto.toCityId ?? current.toCityId,
      dayId: dto.dayId ?? current.dayId?.toString(),
      currency: dto.currency,
    };
    await this.assertTransportCostValid(itinerary, merged);

    const fields: Record<string, unknown> = {};
    const set = (field: string, value: unknown) => {
      fields[`transportCosts.$.${field}`] = value;
    };
    if (dto.fromCityId !== undefined) set('fromCityId', dto.fromCityId);
    if (dto.toCityId !== undefined) set('toCityId', dto.toCityId);
    if (dto.dayId !== undefined) set('dayId', new Types.ObjectId(dto.dayId));
    if (dto.mode !== undefined) set('mode', dto.mode);
    if (dto.description !== undefined) {
      set('description', dto.description || null);
    }
    if (dto.amountMinor !== undefined) set('amountMinor', dto.amountMinor);
    if (dto.currency !== undefined) set('currency', dto.currency);

    const updated = await this.itineraryModel
      .findOneAndUpdate(
        {
          ...filter,
          'days._id': new Types.ObjectId(merged.dayId),
          'days.cityId': { $all: [merged.fromCityId, merged.toCityId] },
        },
        { $set: fields },
        { returnDocument: 'after', runValidators: true },
      )
      .lean<StoredDetail>()
      .exec();
    if (updated) return this.ownerView(updated);
    // The cost or itinerary was removed, or the days changed, between the check and the write.
    const stillThere = await this.itineraryModel.exists(filter).exec();
    if (!stillThere) throw transportCostNotFound();
    throw fieldError('dayId', 'The itinerary days changed; please try again');
  }

  // ITN-16: deletes a transport cost (the frontend asks for confirmation first, GEN-03).
  async removeTransportCost(ownerUserId: string, id: string): Promise<void> {
    if (!isValidObjectId(id)) throw transportCostNotFound();
    const result = await this.itineraryModel
      .updateOne(
        { 'transportCosts._id': id, ownerUserId },
        { $pull: { transportCosts: { _id: new Types.ObjectId(id) } } },
      )
      .exec();
    if (result.matchedCount === 0) throw transportCostNotFound();
  }

  private findTransportContext(
    filter: Record<string, unknown>,
  ): Promise<StoredTransportContext | null> {
    return this.itineraryModel
      .findOne(filter)
      .select({
        countryIds: 1,
        'days._id': 1,
        'days.cityId': 1,
        transportCosts: 1,
      })
      .lean<StoredTransportContext>()
      .exec();
  }

  // ITN-16: the day belongs to this itinerary; both cities differ, exist, are in the
  // itinerary's countries and appear in its days (SCHEMA.md §8.1).
  private async assertTransportCostValid(
    itinerary: StoredTransportContext,
    cost: {
      fromCityId: string;
      toCityId: string;
      dayId?: string;
      currency?: string;
    },
  ): Promise<void> {
    if (cost.fromCityId === cost.toCityId) {
      throw fieldError('toCityId', 'To city must differ from from city');
    }
    // GEN-12: totals and the display-currency conversion (ITN-14, ITN-18) need a supported code.
    if (
      cost.currency !== undefined &&
      !(await this.referenceDataService.isSupportedCurrency(cost.currency))
    ) {
      throw fieldError('currency', `Unsupported currency: ${cost.currency}`);
    }
    if (
      !cost.dayId ||
      !itinerary.days.some((d) => d._id.toString() === cost.dayId)
    ) {
      throw fieldError('dayId', 'Day does not exist in this itinerary');
    }
    const dayCityIds = new Set(itinerary.days.map((d) => d.cityId));
    for (const field of ['fromCityId', 'toCityId'] as const) {
      await this.assertCityAllowed(cost[field], itinerary.countryIds, field);
      if (!dayCityIds.has(cost[field])) {
        throw fieldError(field, 'The city must appear in the itinerary days');
      }
    }
  }

  private async findDayContext(
    ownerUserId: string,
    id: string,
  ): Promise<StoredDayContext> {
    if (!isValidObjectId(id)) throw itineraryNotFound();
    const itinerary = await this.itineraryModel
      .findOne({ _id: id, ownerUserId })
      .select({ countryIds: 1, 'days._id': 1 })
      .lean<StoredDayContext>()
      .exec();
    if (!itinerary) throw itineraryNotFound();
    return itinerary;
  }

  // GEN-12: an activity cost must use a supported currency, so budget totals and the
  // conversion to the display currency (ITN-18) can always handle it.
  private async assertSupportedCostCurrency(
    cost: { currency: string } | null | undefined,
  ): Promise<void> {
    if (!cost) return;
    if (!(await this.referenceDataService.isSupportedCurrency(cost.currency))) {
      throw fieldError(
        'cost.currency',
        `Unsupported currency: ${cost.currency}`,
      );
    }
  }

  // ITN-01 / ITN-05: every day's city must stay in one of the itinerary's countries, so a
  // country cannot be removed while days are in its cities. The days are named (1-based).
  private async assertDaysStayInCountries(
    ownerUserId: string,
    id: string,
    countryIds: string[],
  ): Promise<void> {
    const itinerary = await this.itineraryModel
      .findOne({ _id: id, ownerUserId })
      .select({ 'days.cityId': 1 })
      .lean<{ days: { cityId: string }[] }>()
      .exec();
    if (!itinerary) throw itineraryNotFound();
    if (itinerary.days.length === 0) return;

    const cities = await this.referenceDataService.findCitiesByIds(
      itinerary.days.map((day) => day.cityId),
    );
    const outside = itinerary.days.flatMap((day, index) => {
      const country = cities.get(day.cityId)?.countryCode;
      return country && !countryIds.includes(country)
        ? [{ dayNumber: index + 1, country }]
        : [];
    });
    if (outside.length > 0) {
      const removed = [...new Set(outside.map((day) => day.country))].join(
        ', ',
      );
      const days = outside.map((day) => day.dayNumber).join(', ');
      throw fieldError(
        'countryIds',
        `Day ${days} ${outside.length === 1 ? 'is' : 'are'} in ${removed}; change ${outside.length === 1 ? "that day's" : "those days'"} city before removing the country`,
      );
    }
  }

  private async assertCountriesExist(countryIds: string[]): Promise<void> {
    const existing =
      await this.referenceDataService.findExistingCountryIds(countryIds);
    const unknown = countryIds.filter((code) => !existing.has(code));
    if (unknown.length > 0) throw unknownCountries(unknown);
  }

  // ITN-05: the city comes from the shared reference list and must be in one of the
  // itinerary's countries (SCHEMA.md §8.1).
  private async assertCityAllowed(
    cityId: string,
    countryIds: string[],
    field = 'cityId',
  ): Promise<void> {
    const city = await this.referenceDataService.findCityById(cityId);
    if (!city) throw fieldError(field, 'City does not exist');
    if (!countryIds.includes(city.countryCode)) {
      throw fieldError(
        field,
        "The city is not in one of the itinerary's countries",
      );
    }
  }
}
