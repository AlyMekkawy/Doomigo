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
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { CreateItineraryDto } from './dto/create-itinerary.dto';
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

const itineraryNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Itinerary not found',
  });

const unknownCountries = (codes: string[]) => {
  const message = `Unknown country code(s): ${codes.join(', ')}`;
  return new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    details: { countryIds: [message] },
  });
};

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

  // ITN-01: a hard delete (SCHEMA.md §10.2). Clones are separate documents with their
  // own clonedFrom snapshot, so they are left as they are.
  async remove(ownerUserId: string, id: string): Promise<void> {
    if (!isValidObjectId(id)) throw itineraryNotFound();
    const result = await this.itineraryModel
      .deleteOne({ _id: id, ownerUserId })
      .exec();
    if (result.deletedCount === 0) throw itineraryNotFound();
  }

  private async assertCountriesExist(countryIds: string[]): Promise<void> {
    const existing =
      await this.referenceDataService.findExistingCountryIds(countryIds);
    const unknown = countryIds.filter((code) => !existing.has(code));
    if (unknown.length > 0) throw unknownCountries(unknown);
  }
}
