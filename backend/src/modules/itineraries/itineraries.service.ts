import {
  BadRequestException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, isValidObjectId } from 'mongoose';

import { ReferenceDataService } from '../reference-data/reference-data.service';
import { CreateItineraryDto } from './dto/create-itinerary.dto';
import { UpdateItineraryDto } from './dto/update-itinerary.dto';
import { Visibility } from './itineraries.enums';
import { Itinerary } from './schemas/itinerary.schema';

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
