import {
  BadRequestException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter } from 'mongoose';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { getBookingCurrency } from '../../config/business.constants';
import { Airport } from './schemas/airport.schema';
import { City } from './schemas/city.schema';
import { Country } from './schemas/country.schema';

export interface CityReference {
  id: string;
  countryCode: string;
  timeZone: string | null;
}

// ITN-01 / HTL-11: what the country and city pickers show.
export interface CountryOption {
  code: string;
  name: string;
}
export interface CityOption {
  id: string;
  name: string;
  countryCode: string;
}

// FLT-02: what the airport list shows (IATA code, name, city, country, IANA time zone).
export interface AirportReference {
  iataCode: string;
  name: string;
  city: { id: string; name: string };
  country: { code: string; name: string };
  timeZone: string;
}

// Values arrive normalised by ListAirportsQueryDto (countryCode uppercase, cityId lowercase).
export interface ListAirportsFilter {
  q?: string;
  countryCode?: string;
  cityId?: string;
}

// FLT-02: the airports matching the filters (q: IATA code or name, literally, case-insensitive).
const airportFilter = (query: ListAirportsFilter): QueryFilter<Airport> => {
  const filter: QueryFilter<Airport> = {};
  if (query.countryCode) filter.countryCode = query.countryCode;
  if (query.cityId) filter.cityId = query.cityId;
  if (query.q) {
    const pattern = new RegExp(escapeRegex(query.q), 'i');
    filter.$or = [{ _id: pattern }, { name: pattern }];
  }
  return filter;
};

interface StoredAirport {
  _id: string;
  name: string;
  cityId: string;
  countryCode: string;
  timeZone: string;
}

const AIRPORT_FIELDS = { name: 1, cityId: 1, countryCode: 1, timeZone: 1 };
const IATA_CODE = /^[A-Z]{3}$/;

const normalizeIataCode = (code: unknown): string =>
  typeof code === 'string' ? code.trim().toUpperCase() : '';

const escapeRegex = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const airportNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Airport not found',
  });

@Injectable()
export class ReferenceDataService {
  constructor(
    @InjectModel(City.name) private readonly cityModel: Model<City>,
    @InjectModel(Country.name) private readonly countryModel: Model<Country>,
    @InjectModel(Airport.name) private readonly airportModel: Model<Airport>,
  ) {}

  // ITN-01 / C-06: every predefined country for country pickers, sorted by name. Not paginated
  // (a short, fixed list, like the currencies).
  async listCountries(): Promise<CountryOption[]> {
    const countries = await this.countryModel
      .find()
      .sort({ name: 1, _id: 1 })
      .select({ name: 1 })
      .lean<{ _id: string; name: string }[]>()
      .exec();
    return countries.map((country) => ({
      code: country._id,
      name: country.name,
    }));
  }

  // ITN-01 / HTL-11 / GEN-05: one page of predefined cities sorted by name, optionally within a
  // country and matching q (case-insensitive substring of the name, taken literally).
  async listCities(
    query: { q?: string; countryCode?: string } & {
      page: number;
      limit: number;
    },
  ): Promise<Paginated<CityOption>> {
    const filter: QueryFilter<City> = {};
    if (query.countryCode) filter.countryCode = query.countryCode;
    if (query.q) filter.name = new RegExp(escapeRegex(query.q), 'i');

    const [cities, total] = await Promise.all([
      this.cityModel
        .find(filter)
        .sort({ name: 1, _id: 1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .select({ name: 1, countryCode: 1 })
        .lean<{ _id: string; name: string; countryCode: string }[]>()
        .exec(),
      this.cityModel.countDocuments(filter).exec(),
    ]);
    return {
      items: cities.map((city) => ({
        id: city._id,
        name: city.name,
        countryCode: city.countryCode,
      })),
      page: query.page,
      limit: query.limit,
      total,
    };
  }

  // GEN-12 / ACC-09: the supported currencies are the seeded countries' currencies plus the
  // platform booking currency, sorted. Used for the display-currency choice.
  async findSupportedCurrencies(): Promise<string[]> {
    const currencies = await this.countryModel.distinct('currency').exec();
    return [
      ...new Set([...(currencies as string[]), getBookingCurrency()]),
    ].sort();
  }

  async isSupportedCurrency(code: string): Promise<boolean> {
    if (code === getBookingCurrency()) return true;
    return (await this.countryModel.exists({ currency: code }).exec()) !== null;
  }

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

  // ITN-01: the given cities by id, in one query; unknown ids are simply absent.
  async findCitiesByIds(ids: string[]): Promise<Map<string, CityReference>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();

    const cities = await this.cityModel
      .find({ _id: { $in: unique } })
      .select({ countryCode: 1, timeZone: 1 })
      .lean<{ _id: string; countryCode: string; timeZone?: string | null }[]>()
      .exec();
    return new Map(
      cities.map((city) => [
        city._id,
        {
          id: city._id,
          countryCode: city.countryCode,
          timeZone: city.timeZone ?? null,
        },
      ]),
    );
  }

  // FLT-02 / ITN-28: city names by id, in one query; unknown ids are simply absent.
  async findCityNamesByIds(ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();

    const cities = await this.cityModel
      .find({ _id: { $in: unique } })
      .select({ name: 1 })
      .lean<{ _id: string; name: string }[]>()
      .exec();
    return new Map(cities.map((city) => [city._id, city.name]));
  }

  // FLT-02 / ITN-28: country names by code, in one query; unknown codes are simply absent.
  async findCountryNamesByIds(ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();

    const countries = await this.countryModel
      .find({ _id: { $in: unique } })
      .select({ name: 1 })
      .lean<{ _id: string; name: string }[]>()
      .exec();
    return new Map(countries.map((country) => [country._id, country.name]));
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

  // FLT-02: the predefined airport list, sorted by name. `q` matches the IATA code or the
  // name (case-insensitive substring). Not paginated: GEN-05 applies to lists longer than
  // 10 rows and the official dataset is smaller than that.
  async findAllAirports(
    query: ListAirportsFilter = {},
  ): Promise<AirportReference[]> {
    const airports = await this.airportModel
      .find(airportFilter(query))
      .sort({ name: 1, _id: 1 })
      .select(AIRPORT_FIELDS)
      .lean<StoredAirport[]>()
      .exec();
    return this.withPlaceNames(airports);
  }

  // FLT-02 / GEN-05: GET /api/airports, one page of the filtered airports (sorted by name). The
  // unpaged findAllAirports stays for internal use (ITN-26 needs every airport of a city).
  async listAirports(
    query: ListAirportsFilter & { page: number; limit: number },
  ): Promise<Paginated<AirportReference>> {
    const filter = airportFilter(query);
    const [airports, total] = await Promise.all([
      this.airportModel
        .find(filter)
        .sort({ name: 1, _id: 1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .select(AIRPORT_FIELDS)
        .lean<StoredAirport[]>()
        .exec(),
      this.airportModel.countDocuments(filter).exec(),
    ]);
    return {
      items: await this.withPlaceNames(airports),
      page: query.page,
      limit: query.limit,
      total,
    };
  }

  // FLT-02: one airport by IATA code (case-insensitive); unknown → 404.
  async findAirportById(iataCode: string): Promise<AirportReference> {
    const code = normalizeIataCode(iataCode);
    if (!IATA_CODE.test(code)) throw airportNotFound();

    const airport = await this.airportModel
      .findById(code)
      .select(AIRPORT_FIELDS)
      .lean<StoredAirport>()
      .exec();
    if (!airport) throw airportNotFound();

    const [reference] = await this.withPlaceNames([airport]);
    return reference;
  }

  // FLT-02: flight creation (FLT-03) and flight search (FLT-11) accept only airports from the
  // predefined list. Takes { requestField: iataCode } and returns the airports under the same
  // keys; an unknown code fails with 400 VALIDATION_FAILED on its own field.
  async validateAirportsExist<K extends string>(
    codesByField: Record<K, string>,
  ): Promise<Record<K, AirportReference>> {
    const fields = Object.keys(codesByField) as K[];
    const codes = new Map<K, string>(
      fields.map((field) => [field, normalizeIataCode(codesByField[field])]),
    );

    const lookup = [...new Set(codes.values())].filter((code) =>
      IATA_CODE.test(code),
    );
    const airports =
      lookup.length === 0
        ? []
        : await this.airportModel
            .find({ _id: { $in: lookup } })
            .select(AIRPORT_FIELDS)
            .lean<StoredAirport[]>()
            .exec();
    const byCode = new Map(
      (await this.withPlaceNames(airports)).map((airport) => [
        airport.iataCode,
        airport,
      ]),
    );

    const details: Record<string, string[]> = {};
    const result = {} as Record<K, AirportReference>;
    for (const field of fields) {
      const airport = byCode.get(codes.get(field) ?? '');
      if (airport) result[field] = airport;
      else details[field] = ['Airport is not in the predefined airport list'];
    }
    if (Object.keys(details).length > 0) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details,
      });
    }
    return result;
  }

  // GEN-06: each airport's IANA time zone by IATA code, in one query; unknown codes are absent.
  // Used to show stored flights' times in each airport's local time.
  async findAirportTimeZones(codes: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(codes.map(normalizeIataCode))].filter((code) =>
      IATA_CODE.test(code),
    );
    if (unique.length === 0) return new Map();

    const airports = await this.airportModel
      .find({ _id: { $in: unique } })
      .select({ timeZone: 1 })
      .lean<{ _id: string; timeZone: string }[]>()
      .exec();
    return new Map(airports.map((airport) => [airport._id, airport.timeZone]));
  }

  // FLT-17: airports by IATA code, with their city and country names and time zone, in one
  // query (plus one each for the place names); unknown codes are absent.
  async findAirportsByCodes(
    codes: string[],
  ): Promise<Map<string, AirportReference>> {
    const unique = [...new Set(codes.map(normalizeIataCode))].filter((code) =>
      IATA_CODE.test(code),
    );
    if (unique.length === 0) return new Map();

    const airports = await this.airportModel
      .find({ _id: { $in: unique } })
      .select(AIRPORT_FIELDS)
      .lean<StoredAirport[]>()
      .exec();
    const references = await this.withPlaceNames(airports);
    return new Map(references.map((airport) => [airport.iataCode, airport]));
  }

  // Resolves the city and country names with one query each.
  private async withPlaceNames(
    airports: StoredAirport[],
  ): Promise<AirportReference[]> {
    if (airports.length === 0) return [];

    const [cityNames, countryNames] = await Promise.all([
      this.findCityNamesByIds(airports.map((airport) => airport.cityId)),
      this.findCountryNamesByIds(
        airports.map((airport) => airport.countryCode),
      ),
    ]);

    // The seed guarantees both rows exist; fall back to the id rather than fail.
    return airports.map((airport) => ({
      iataCode: airport._id,
      name: airport.name,
      city: {
        id: airport.cityId,
        name: cityNames.get(airport.cityId) ?? airport.cityId,
      },
      country: {
        code: airport.countryCode,
        name: countryNames.get(airport.countryCode) ?? airport.countryCode,
      },
      timeZone: airport.timeZone,
    }));
  }

  // ITN-21: codes of the countries whose name contains the keyword (case-insensitive,
  // matched as literal text), for the public itinerary keyword search.
  async findCountryIdsByName(keyword: string): Promise<string[]> {
    const countries = await this.countryModel
      .find({ name: { $regex: escapeRegex(keyword), $options: 'i' } })
      .select({ _id: 1 })
      .lean<{ _id: string }[]>()
      .exec();
    return countries.map((country) => country._id);
  }

  // HTL-11: ids of the seeded cities in a country, for the hotel search by country.
  async findCityIdsByCountry(countryCode: string): Promise<string[]> {
    const cities = await this.cityModel
      .find({ countryCode })
      .select({ _id: 1 })
      .lean<{ _id: string }[]>()
      .exec();
    return cities.map((city) => city._id);
  }

  // ITN-21: ids of the cities whose name contains the keyword (case-insensitive, literal).
  async findCityIdsByName(keyword: string): Promise<string[]> {
    const cities = await this.cityModel
      .find({ name: { $regex: escapeRegex(keyword), $options: 'i' } })
      .select({ _id: 1 })
      .lean<{ _id: string }[]>()
      .exec();
    return cities.map((city) => city._id);
  }
}
