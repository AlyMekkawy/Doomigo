import {
  BadRequestException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, isValidObjectId } from 'mongoose';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { Image, ImageMimeType } from '../../common/schemas/image.schema';
import { MAX_ITINERARY_DAYS } from '../../config/business.constants';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { AddItineraryDayDto } from './dto/add-itinerary-day.dto';
import { CreateItineraryDto } from './dto/create-itinerary.dto';
import { UpdateItineraryDayDto } from './dto/update-itinerary-day.dto';
import { UpdateItineraryDto } from './dto/update-itinerary.dto';
import { BudgetCategory, TransportMode, Visibility } from './itineraries.enums';
import {
  Activity,
  BudgetEntry,
  ClonedFrom,
  Itinerary,
  ItineraryDay,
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
  fieldError('days', `An itinerary can have at most ${MAX_ITINERARY_DAYS} days`);

// What addDay/updateDay need to validate a change before writing it.
interface StoredDayContext {
  _id: Types.ObjectId;
  countryIds: string[];
  days: { _id: Types.ObjectId }[];
}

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

// A run of consecutive days spent in the same city (SCHEMA.md §8.1).
export interface CityGroup {
  cityId: string;
  fromDay: number;
  toDay: number;
}

export interface TransportCostView {
  id: string;
  fromCityId: string;
  toCityId: string;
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

const toCityGroups = (days: ItineraryDayView[]): CityGroup[] => {
  const groups: CityGroup[] = [];
  for (const day of days) {
    const last = groups[groups.length - 1];
    if (last?.cityId === day.cityId) {
      last.toDay = day.dayNumber;
    } else {
      groups.push({ cityId: day.cityId, fromDay: day.dayNumber, toDay: day.dayNumber });
    }
  }
  return groups;
};

const toTransportCostView = (cost: TransportCost): TransportCostView => ({
  id: cost._id.toString(),
  fromCityId: cost.fromCityId,
  toCityId: cost.toCityId,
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

const toDetail = (itinerary: StoredDetail): ItineraryDetail => {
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
    clonedFrom: itinerary.clonedFrom ? toClonedFromView(itinerary.clonedFrom) : null,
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
  ) {}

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

    const fields: Partial<Pick<Itinerary, 'title' | 'countryIds' | 'startDate'>> = {};
    if (dto.title !== undefined) fields.title = dto.title;
    if (dto.countryIds !== undefined) fields.countryIds = dto.countryIds;
    if (dto.startDate !== undefined) fields.startDate = dto.startDate;

    const updated = await this.itineraryModel
      .findOneAndUpdate(
        { _id: id, ownerUserId },
        { $set: fields },
        { returnDocument: 'after', runValidators: true },
      )
      .select(RESPONSE_FIELDS)
      .lean<StoredItinerary>()
      .exec();
    if (!updated) throw itineraryNotFound();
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
  async getById(ownerUserId: string, id: string): Promise<ItineraryDetail> {
    if (!isValidObjectId(id)) throw itineraryNotFound();
    const itinerary = await this.itineraryModel
      .findOne({ _id: id, ownerUserId })
      .lean<StoredDetail>()
      .exec();
    if (!itinerary) throw itineraryNotFound();
    return toDetail(itinerary);
  }

  // BLG-13: what the blog needs to decide whether an itinerary can be linked from a post
  // and shown on its public page. Null for a malformed or unknown id. The caller applies the
  // visibility rules (ACC-11, ITN-20) and the owner-status rule (ACC-12).
  // TODO(GEN-10): once itineraries can be hidden by moderation, return that flag too so a
  // hidden itinerary is not shown on public post pages.
  async findLinkSummary(id: string): Promise<ItineraryLinkSummary | null> {
    if (!isValidObjectId(id)) return null;
    const itinerary = await this.itineraryModel
      .findById(id)
      .select({ ownerUserId: 1, title: 1, visibility: 1 })
      .lean<{
        _id: Types.ObjectId;
        ownerUserId: Types.ObjectId;
        title: string;
        visibility: Visibility;
      }>()
      .exec();
    if (!itinerary) return null;
    return {
      id: itinerary._id.toString(),
      ownerUserId: itinerary.ownerUserId.toString(),
      title: itinerary.title,
      visibility: itinerary.visibility,
    };
  }

  // ITN-01: a hard delete (SCHEMA.md §10.2). Clones are separate documents with their
  // own clonedFrom snapshot, so they are left as they are.
  async remove(ownerUserId: string, id: string): Promise<void> {
    if (!isValidObjectId(id)) throw itineraryNotFound();
    const result = await this.itineraryModel
      .deleteOne({ _id: id, ownerUserId })
      .exec();
    if (result.deletedCount === 0) throw itineraryNotFound();
  }

  // ITN-05: appends a day. The $expr filter re-checks the limit at write time, so two
  // requests racing for the last slot cannot both succeed.
  async addDay(
    ownerUserId: string,
    id: string,
    dto: AddItineraryDayDto,
  ): Promise<ItineraryDetail> {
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
    return toDetail(updated);
  }

  // ITN-05: changes a day's city and/or notes; an empty notes string clears them.
  async updateDay(
    ownerUserId: string,
    id: string,
    dayId: string,
    dto: UpdateItineraryDayDto,
  ): Promise<ItineraryDetail> {
    if (!isValidObjectId(dayId)) throw dayNotFound();
    const itinerary = await this.findDayContext(ownerUserId, id);
    if (!itinerary.days.some((day) => day._id.toString() === dayId)) {
      throw dayNotFound();
    }
    if (dto.cityId !== undefined) {
      await this.assertCityAllowed(dto.cityId, itinerary.countryIds);
    }

    const fields: Record<string, string | null> = {};
    if (dto.cityId !== undefined) fields['days.$.cityId'] = dto.cityId;
    if (dto.notes !== undefined) fields['days.$.notes'] = dto.notes || null;

    const updated = await this.itineraryModel
      .findOneAndUpdate(
        { _id: id, ownerUserId, 'days._id': dayId },
        { $set: fields },
        { returnDocument: 'after', runValidators: true },
      )
      .lean<StoredDetail>()
      .exec();
    // The day or itinerary was removed between the check and the write.
    if (!updated) throw dayNotFound();
    return toDetail(updated);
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
      const removed = [...new Set(outside.map((day) => day.country))].join(', ');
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
  private async assertCityAllowed(cityId: string, countryIds: string[]): Promise<void> {
    const city = await this.referenceDataService.findCityById(cityId);
    if (!city) throw fieldError('cityId', 'City does not exist');
    if (!countryIds.includes(city.countryCode)) {
      throw fieldError('cityId', "The city is not in one of the itinerary's countries");
    }
  }
}
