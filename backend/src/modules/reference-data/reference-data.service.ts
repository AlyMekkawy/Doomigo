import {
  BadRequestException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter } from 'mongoose';

import { Airport, AirportDocument } from './schemas/airport.schema';
import { City, CityDocument } from './schemas/city.schema';

export interface CityReference {
  id: string;
  countryCode: string;
  timeZone: string | null;
}

export interface AirportReference {
  id: string;
  iataCode: string;
  name: string;
  cityId: string;
  countryCode: string;
  city: string;
  country: string;
  timeZone: string;
}

export interface ListAirportsFilter {
  q?: string;
  countryCode?: string;
  cityId?: string;
}

const toAirportReference = (doc: {
  _id: string;
  name: string;
  cityId: string;
  countryCode: string;
  timeZone: string;
}): AirportReference => ({
  id: doc._id,
  iataCode: doc._id,
  name: doc.name,
  cityId: doc.cityId,
  countryCode: doc.countryCode,
  city: doc.cityId,
  country: doc.countryCode,
  timeZone: doc.timeZone,
});

@Injectable()
export class ReferenceDataService {
  constructor(
    @InjectModel(City.name) private readonly cityModel: Model<CityDocument>,
    @InjectModel(Airport.name)
    private readonly airportModel: Model<AirportDocument>,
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

  /**
   * FLT-02: Returns the predefined, read-only list of airports sorted by name ascending.
   * Supports optional case-insensitive substring search by query `q` (IATA code or name),
   * exact country code filtering, and exact city ID filtering.
   */
  async findAllAirports(
    query?: ListAirportsFilter,
  ): Promise<AirportReference[]> {
    const filter: QueryFilter<AirportDocument> = {};

    if (query?.countryCode?.trim()) {
      filter.countryCode = query.countryCode.trim().toUpperCase();
    }

    if (query?.cityId?.trim()) {
      filter.cityId = query.cityId.trim().toLowerCase();
    }

    if (query?.q?.trim()) {
      const escaped = query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      filter.$or = [{ _id: regex }, { name: regex }];
    }

    const airports = await this.airportModel
      .find(filter)
      .sort({ name: 1, _id: 1 })
      .lean<{
        _id: string;
        name: string;
        cityId: string;
        countryCode: string;
        timeZone: string;
      }[]>()
      .exec();

    return airports.map(toAirportReference);
  }

  /**
   * FLT-02: Normalizes IATA code and retrieves airport by _id.
   * Throws 404 NOT_FOUND if the airport does not exist.
   */
  async findAirportById(iataCode: string): Promise<AirportReference> {
    const normalized = (iataCode ?? '').trim().toUpperCase();
    if (!normalized) {
      throw new NotFoundException({
        statusCode: HttpStatus.NOT_FOUND,
        code: 'NOT_FOUND',
        message: 'Airport not found',
      });
    }

    const airport = await this.airportModel
      .findById(normalized)
      .lean<{
        _id: string;
        name: string;
        cityId: string;
        countryCode: string;
        timeZone: string;
      }>()
      .exec();

    if (!airport) {
      throw new NotFoundException({
        statusCode: HttpStatus.NOT_FOUND,
        code: 'NOT_FOUND',
        message: 'Airport not found',
      });
    }

    return toAirportReference(airport);
  }

  /**
   * Alias for findAirportById for callers referencing by IATA code.
   */
  async findAirportByIataCode(iataCode: string): Promise<AirportReference> {
    return this.findAirportById(iataCode);
  }

  /**
   * Helper for FLT-03 and FLT-11:
   * Validates that all supplied IATA codes exist in the predefined FLT-02 airport list.
   * Throws BadRequestException (INVALID_AIRPORT) if any code is missing.
   */
  async validateAirportsExist(
    iataCodes: string[],
  ): Promise<AirportReference[]> {
    if (!iataCodes || iataCodes.length === 0) {
      return [];
    }

    const normalizedCodes = iataCodes.map((code) =>
      (code ?? '').trim().toUpperCase(),
    );
    const uniqueCodes = Array.from(new Set(normalizedCodes));

    const airports = await this.airportModel
      .find({ _id: { $in: uniqueCodes } })
      .lean<{
        _id: string;
        name: string;
        cityId: string;
        countryCode: string;
        timeZone: string;
      }[]>()
      .exec();

    const foundSet = new Set(airports.map((a) => a._id));
    const missing = uniqueCodes.filter((code) => !code || !foundSet.has(code));

    if (missing.length > 0) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'INVALID_AIRPORT',
        message: `Airport not found: ${missing.join(', ')}`,
      });
    }

    return airports.map(toAirportReference);
  }
}
