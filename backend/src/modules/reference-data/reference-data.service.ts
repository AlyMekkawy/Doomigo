import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { City } from './schemas/city.schema';
import { Country } from './schemas/country.schema';

export interface CityReference {
  id: string;
  countryCode: string;
  timeZone: string | null;
}

@Injectable()
export class ReferenceDataService {
  constructor(
    @InjectModel(City.name) private readonly cityModel: Model<City>,
    @InjectModel(Country.name) private readonly countryModel: Model<Country>,
  ) {}

  // ITN-01: which of the given country codes exist in the reference data.
  async findExistingCountryIds(ids: string[]): Promise<Set<string>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Set();

    const found = await this.countryModel
      .find({ _id: { $in: unique } })
      .select({ _id: 1 })
      .lean<{ _id: string }[]>()
      .exec();
    return new Set(found.map((country) => country._id));
  }

  async findCityById(id: string): Promise<CityReference | null> {
    const city = await this.cityModel
      .findById(id)
      .select({ countryCode: 1, timeZone: 1 })
      .lean<{ _id: string; countryCode: string; timeZone?: string | null }>()
      .exec();

    if (!city) return null;
    return {
      id: city._id,
      countryCode: city.countryCode,
      timeZone: city.timeZone ?? null,
    };
  }
}
