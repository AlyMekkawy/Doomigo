import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { City } from './schemas/city.schema';

export interface CityReference {
  id: string;
  countryCode: string;
  timeZone: string | null;
}

@Injectable()
export class ReferenceDataService {
  constructor(
    @InjectModel(City.name) private readonly cityModel: Model<City>,
  ) {}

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
