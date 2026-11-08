import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { UsersService } from '../users/users.service';
import { Visibility } from './itineraries.enums';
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

interface StoredPublicSummary {
  _id: Types.ObjectId;
  ownerUserId: Types.ObjectId;
  title: string;
  countryIds: string[];
  startDate: string;
  dayCount: number;
  publishedAt: Date | null;
}

// Same fallback as the blog lists, for an author record that no longer exists.
const UNKNOWN_AUTHOR_NAME = 'Deleted user';

// Public (guest) reads of itineraries. Kept apart from ItinerariesService, whose
// routes are all owner-only.
@Injectable()
export class PublicItinerariesService {
  constructor(
    @InjectModel(Itinerary.name)
    private readonly itineraryModel: Model<Itinerary>,
    private readonly usersService: UsersService,
  ) {}

  // ITN-20: PUBLIC itineraries, most recently published first. Read live on every call,
  // so one set back to PRIVATE drops out at once. ACC-12: itineraries of deactivated
  // owners are left out of the page and the total, as in the blog's public list.
  async search({
    page,
    limit,
  }: {
    page: number;
    limit: number;
  }): Promise<Paginated<PublicItinerarySummary>> {
    const deactivatedIds = await this.usersService.findDeactivatedUserIds();
    // aggregate does not cast, so the filter uses the stored types directly.
    const filter = {
      visibility: Visibility.PUBLIC,
      ownerUserId: { $nin: deactivatedIds },
    };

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
}
