import {
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, isValidObjectId } from 'mongoose';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { StorageService } from '../../common/media/storage.service';
import {
  seesHidden,
  type Viewer,
} from '../../common/moderation/hidden-visibility';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { AccountStatus } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { Visibility } from './itineraries.enums';
import { toDetail } from './itineraries.service';
import type {
  ItineraryDetail,
  OwnerItineraryDetail,
} from './itineraries.service';
import { Itinerary } from './schemas/itinerary.schema';

// ITN-20: one row of the public search. Only what a stranger may see: no owner email,
// no days, notes, budgets or transport costs.
export interface PublicItinerarySummary {
  id: string;
  title: string;
  countryIds: string[];
  startDate: string;
  dayCount: number;
  publishedAt: Date | null;
  author: { id: string; name: string };
}

// ITN-21: the read-only public view. toDetail never includes ownerUserId or storageKey.
export type PublicItineraryDetail = ItineraryDetail & {
  author: { id: string; name: string };
  // GEN-10: true only for the owner or an admin opening a hidden itinerary.
  isHidden: boolean;
};

// ITN-20 / ITN-21 search options; all filters are optional and combined with AND.
export interface PublicSearchOptions {
  page: number;
  limit: number;
  q?: string;
  minDays?: number;
  maxDays?: number;
  countryId?: string;
  cityId?: string;
}

interface StoredPublicSummary {
  _id: Types.ObjectId;
  ownerUserId: Types.ObjectId;
  title: string;
  countryIds: string[];
  startDate: string;
  dayCount: number;
  publishedAt: Date | null;
}

// The stored document shape toDetail reads.
type StoredDetail = Parameters<typeof toDetail>[0];

// Same fallback as the blog lists, for an author record that no longer exists.
const UNKNOWN_AUTHOR_NAME = 'Deleted user';

const itineraryNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Itinerary not found',
  });

const cannotCloneOwn = () =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'FORBIDDEN',
    message: 'You cannot clone your own itinerary',
  });

// ITN-21: the keyword is matched literally. Every regex metacharacter is escaped, so
// input such as "(a+)+$" or ".*" cannot act as a pattern.
export const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Public (guest) reads of itineraries, and cloning them. Kept apart from
// ItinerariesService, whose routes are all owner-only.
@Injectable()
export class PublicItinerariesService {
  constructor(
    @InjectModel(Itinerary.name)
    private readonly itineraryModel: Model<Itinerary>,
    private readonly usersService: UsersService,
    private readonly storageService: StorageService,
    private readonly referenceDataService: ReferenceDataService,
  ) {}

  // ITN-20: PUBLIC itineraries, most recently published first. Read live on every call,
  // so one set back to PRIVATE drops out at once. ACC-12: itineraries of deactivated
  // owners are left out of the page and the total, as in the blog's public list.
  // ITN-21: optional keyword (title, country name or city name; case-insensitive,
  // literal), day-count range, country and city filters.
  async search({
    page,
    limit,
    q,
    minDays,
    maxDays,
    countryId,
    cityId,
  }: PublicSearchOptions): Promise<Paginated<PublicItinerarySummary>> {
    const deactivatedIds = await this.usersService.findDeactivatedUserIds();
    // aggregate does not cast, so the filter uses the stored types directly.
    const filter: Record<string, unknown> = {
      visibility: Visibility.PUBLIC,
      'moderation.isHidden': { $ne: true },
      ownerUserId: { $nin: deactivatedIds },
    };
    if (q !== undefined) {
      // Country and city names live in the reference data, so they are turned into ids first.
      const [countryIds, cityIds] = await Promise.all([
        this.referenceDataService.findCountryIdsByName(q),
        this.referenceDataService.findCityIdsByName(q),
      ]);
      filter.$or = [
        { title: { $regex: escapeRegex(q), $options: 'i' } },
        { countryIds: { $in: countryIds } },
        { 'days.cityId': { $in: cityIds } },
      ];
    }
    // At least minDays days: the day at index minDays - 1 exists.
    if (minDays !== undefined)
      filter[`days.${minDays - 1}`] = { $exists: true };
    // At most maxDays days: there is no day at index maxDays.
    if (maxDays !== undefined) filter[`days.${maxDays}`] = { $exists: false };
    if (countryId !== undefined) filter.countryIds = countryId;
    if (cityId !== undefined) filter['days.cityId'] = cityId;

    return this.queryPublicSummaries(filter, page, limit);
  }

  // BLG-12: one owner's PUBLIC, not hidden itineraries, most recently published first.
  // The caller has already checked that the owner exists and is not deactivated.
  listPublicByOwner(
    ownerId: string,
    page: number,
    limit: number,
  ): Promise<Paginated<PublicItinerarySummary>> {
    return this.queryPublicSummaries(
      {
        visibility: Visibility.PUBLIC,
        'moderation.isHidden': { $ne: true },
        ownerUserId: new Types.ObjectId(ownerId),
      },
      page,
      limit,
    );
  }

  // BON-02: the PUBLIC, not hidden itineraries among `ids` whose owner is not deactivated,
  // by id. Unknown, malformed, private, hidden and deactivated-author ids are left out.
  async findPublicSummariesByIds(
    ids: string[],
  ): Promise<Map<string, PublicItinerarySummary>> {
    const validIds = [...new Set(ids)].filter((id) => isValidObjectId(id));
    if (validIds.length === 0) return new Map();

    const deactivatedIds = await this.usersService.findDeactivatedUserIds();
    const { items } = await this.queryPublicSummaries(
      {
        _id: { $in: validIds.map((id) => new Types.ObjectId(id)) },
        visibility: Visibility.PUBLIC,
        'moderation.isHidden': { $ne: true },
        ownerUserId: { $nin: deactivatedIds },
      },
      1,
      validIds.length,
    );
    return new Map(items.map((item) => [item.id, item]));
  }

  private async queryPublicSummaries(
    filter: Record<string, unknown>,
    page: number,
    limit: number,
  ): Promise<Paginated<PublicItinerarySummary>> {
    const [rows, total] = await Promise.all([
      this.itineraryModel
        .aggregate<StoredPublicSummary>([
          { $match: filter },
          { $sort: { publishedAt: -1, _id: -1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
          {
            $project: {
              ownerUserId: 1,
              title: 1,
              countryIds: 1,
              startDate: 1,
              dayCount: { $size: '$days' },
              publishedAt: 1,
            },
          },
        ])
        .exec(),
      this.itineraryModel.countDocuments(filter).exec(),
    ]);

    // Name only; findPublicAuthorsByIds never reads the email.
    const authors = await this.usersService.findPublicAuthorsByIds(
      rows.map((row) => row.ownerUserId.toString()),
    );

    return {
      items: rows.map((row) => {
        const authorId = row.ownerUserId.toString();
        return {
          id: row._id.toString(),
          title: row.title,
          countryIds: row.countryIds,
          startDate: row.startDate,
          dayCount: row.dayCount,
          publishedAt: row.publishedAt ?? null,
          author: {
            id: authorId,
            name: authors.get(authorId)?.name ?? UNKNOWN_AUTHOR_NAME,
          },
        };
      }),
      page,
      limit,
      total,
    };
  }

  // ITN-21: read-only view with author, days, activities and budget entries. GEN-10: a hidden
  // itinerary opens for its owner and admins (`viewer`), flagged isHidden.
  async getPublic(id: string, viewer?: Viewer): Promise<PublicItineraryDetail> {
    const { itinerary, author, isHidden } = await this.findPublicOrThrow(
      id,
      viewer,
    );
    return {
      ...toDetail(itinerary),
      author: { id: itinerary.ownerUserId.toString(), name: author.name },
      isHidden,
    };
  }

  // ITN-21: a registered user copies someone else's PUBLIC itinerary. The copy is
  // PRIVATE, owned by the caller, credits the source in clonedFrom, and shares nothing
  // with the source: every subdocument gets a new _id and every image file is copied.
  async clone(
    callerId: string,
    id: string,
  ): Promise<OwnerItineraryDetail> {
    const { itinerary, author } = await this.findPublicOrThrow(id);
    // SCHEMA.md §8: only itineraries owned by someone else.
    if (itinerary.ownerUserId.toString() === callerId) throw cannotCloneOwn();

    const now = new Date();
    // Files copied so far, deleted again if the clone cannot be saved.
    const copiedKeys: string[] = [];
    try {
      const days = [];
      // Source day id -> clone day id, so a transport cost keeps pointing at "its" day.
      const dayIdMap = new Map<string, Types.ObjectId>();
      for (const day of itinerary.days ?? []) {
        const activities = [];
        for (const activity of day.activities ?? []) {
          const images = [];
          for (const image of activity.images ?? []) {
            const copy = await this.storageService.copy(image.storageKey);
            copiedKeys.push(copy.storageKey);
            images.push({
              _id: new Types.ObjectId(),
              url: copy.url,
              storageKey: copy.storageKey,
              mimeType: image.mimeType,
              sizeBytes: image.sizeBytes,
              uploadedAt: now,
            });
          }
          activities.push({
            _id: new Types.ObjectId(),
            title: activity.title,
            description: activity.description,
            attractionId: activity.attractionId ?? null,
            startTime: activity.startTime ?? null,
            // ITN-10: the cost counts in the budget subtotals, so the clone needs it too.
            cost: activity.cost
              ? {
                  amountMinor: activity.cost.amountMinor,
                  currency: activity.cost.currency,
                }
              : null,
            images,
          });
        }
        const newDayId = new Types.ObjectId();
        dayIdMap.set(day._id.toString(), newDayId);
        days.push({
          _id: newDayId,
          cityId: day.cityId,
          notes: day.notes,
          activities,
          budgetEntries: (day.budgetEntries ?? []).map((entry) => ({
            _id: new Types.ObjectId(),
            category: entry.category,
            description: entry.description,
            amountMinor: entry.amountMinor,
            currency: entry.currency,
          })),
        });
      }

      // One create, so the schema validators (day limit, transport cities) run on the copy.
      const created = await this.itineraryModel.create({
        ownerUserId: new Types.ObjectId(callerId),
        title: itinerary.title,
        description: itinerary.description,
        countryIds: itinerary.countryIds,
        startDate: itinerary.startDate,
        visibility: Visibility.PRIVATE,
        publishedAt: null,
        displayCurrency: itinerary.displayCurrency,
        days,
        transportCosts: (itinerary.transportCosts ?? []).map((cost) => ({
          _id: new Types.ObjectId(),
          fromCityId: cost.fromCityId,
          toCityId: cost.toCityId,
          // ITN-16: the clone's matching day. Left unset (shown as null) when the source
          // cost has none or its day is unknown; never pointed at the source's day.
          dayId: cost.dayId ? dayIdMap.get(cost.dayId.toString()) : undefined,
          mode: cost.mode,
          description: cost.description,
          amountMinor: cost.amountMinor,
          currency: cost.currency,
        })),
        // A snapshot, so the credit survives edits to or deletion of the source.
        clonedFrom: {
          itineraryId: itinerary._id,
          authorUserId: itinerary.ownerUserId,
          authorName: author.name,
          title: itinerary.title,
          clonedAt: now,
        },
      });
      // The copy is the caller's own: owner shape, with no links (ITN-27 links are never copied).
      return {
        ...toDetail(created.toObject() as unknown as StoredDetail),
        linkedBookings: [],
      };
    } catch (error) {
      await Promise.allSettled(
        copiedKeys.map((key) => this.storageService.delete(key)),
      );
      throw error;
    }
  }

  // PUBLIC and owned by a user who is not deactivated (ACC-12); anything else is 404,
  // so a private itinerary's existence is not revealed.
  // GEN-10: with a `viewer` (the public view only), a hidden itinerary also opens for its owner
  // and admins; clone passes none, so a hidden itinerary can never be cloned.
  private async findPublicOrThrow(
    id: string,
    viewer?: Viewer,
  ): Promise<{
    itinerary: StoredDetail;
    author: { name: string };
    isHidden: boolean;
  }> {
    if (!isValidObjectId(id)) throw itineraryNotFound();
    const itinerary = await this.itineraryModel
      .findOne({
        _id: id,
        visibility: Visibility.PUBLIC,
        ...(!viewer && { 'moderation.isHidden': { $ne: true } }),
      })
      .lean<StoredDetail & { moderation?: { isHidden?: boolean } }>()
      .exec();
    if (!itinerary) throw itineraryNotFound();
    const isHidden = itinerary.moderation?.isHidden ?? false;
    if (isHidden && !seesHidden(viewer, itinerary.ownerUserId)) {
      throw itineraryNotFound();
    }

    const ownerId = itinerary.ownerUserId.toString();
    const author = (
      await this.usersService.findPublicAuthorsByIds([ownerId])
    ).get(ownerId);
    if (!author || author.status === AccountStatus.DEACTIVATED) {
      throw itineraryNotFound();
    }
    return { itinerary, author, isHidden };
  }
}
