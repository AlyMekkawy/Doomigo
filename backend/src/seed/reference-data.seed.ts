import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { CsvTable, readCsv } from './csv';
import { AnyModel, log, warn } from './seed.utils';

export interface ReferenceModels {
  Country: AnyModel;
  City: AnyModel;
  Airport: AnyModel;
  Attraction: AnyModel;
}

type SheetName = 'Countries' | 'Cities' | 'Airports' | 'Attractions';

interface SheetSpec {
  name: SheetName;
  idHeader: string;
  headers: string[];
}

// Order matters: parents are seeded before children (SCHEMA.md §3.0).
const SHEETS: SheetSpec[] = [
  {
    name: 'Countries',
    idHeader: 'code',
    headers: ['code', 'name', 'currency'],
  },
  {
    name: 'Cities',
    idHeader: 'city_id',
    headers: ['city_id', 'name', 'country_code'],
  },
  {
    name: 'Airports',
    idHeader: 'iata_code',
    headers: ['iata_code', 'name', 'city_id', 'country_code', 'time_zone'],
  },
  {
    name: 'Attractions',
    idHeader: 'attraction_id',
    headers: ['attraction_id', 'name', 'city_id'],
  },
];

// Files are recognised by their id column, not their file name. Cities is checked last
// because airports and attractions also carry a city_id column.
const detectSheet = (headers: string[]): SheetSpec | undefined =>
  SHEETS.find(
    (sheet) => sheet.name !== 'Cities' && headers.includes(sheet.idHeader),
  ) ?? SHEETS.find((sheet) => headers.includes(sheet.idHeader));

const toDocument = (
  sheet: SheetName,
  values: Record<string, string>,
): Record<string, string> => {
  switch (sheet) {
    case 'Countries':
      return { _id: values.code, name: values.name, currency: values.currency };
    case 'Cities':
      return {
        _id: values.city_id,
        name: values.name,
        countryCode: values.country_code,
      };
    case 'Airports':
      return {
        _id: values.iata_code,
        name: values.name,
        cityId: values.city_id,
        countryCode: values.country_code,
        timeZone: values.time_zone,
      };
    case 'Attractions':
      return {
        _id: values.attraction_id,
        name: values.name,
        cityId: values.city_id,
      };
  }
};

const loadSheets = (directory: string) => {
  const errors: string[] = [];
  const tables = new Map<SheetName, CsvTable>();

  const files = readdirSync(directory).filter((file) =>
    file.toLowerCase().endsWith('.csv'),
  );
  for (const file of files) {
    const table = readCsv(join(directory, file));
    const sheet = detectSheet(table.headers);
    if (!sheet) {
      warn(`${file}: not a known reference sheet; ignored`);
      continue;
    }
    if (tables.has(sheet.name)) {
      errors.push(
        `${file}: second ${sheet.name} file (already read ${tables.get(sheet.name)!.file})`,
      );
      continue;
    }
    for (const header of sheet.headers) {
      if (!table.headers.includes(header)) {
        errors.push(`${file}: missing header "${header}" for ${sheet.name}`);
      }
    }
    for (const header of table.headers) {
      if (!sheet.headers.includes(header)) {
        warn(`${file}: unexpected header "${header}" ignored`);
      }
    }
    tables.set(sheet.name, table);
  }

  for (const sheet of SHEETS) {
    if (!tables.has(sheet.name)) {
      errors.push(`no ${sheet.name} file found in ${directory}`);
    }
  }
  return { tables, errors };
};

const existingIds = async (model: AnyModel) =>
  new Set(
    (await model.find({}, { _id: 1 }).lean<{ _id: string }[]>()).map(
      (doc) => doc._id,
    ),
  );

/**
 * Validates all four sheets before writing anything, then upserts them with $set.
 * Any problem fails the whole seed and nothing is written (SCHEMA.md §3.0).
 */
export const seedReferenceData = async (
  models: ReferenceModels,
  directory: string,
) => {
  const { tables, errors } = loadSheets(directory);
  if (errors.length > 0) {
    throw new Error(`reference data rejected:\n  ${errors.join('\n  ')}`);
  }

  const modelFor: Record<SheetName, AnyModel> = {
    Countries: models.Country,
    Cities: models.City,
    Airports: models.Airport,
    Attractions: models.Attraction,
  };
  const documents = new Map<SheetName, Record<string, string>[]>();
  const cityCountry = new Map<string, string>();
  const known: Record<'Countries' | 'Cities', Set<string>> = {
    Countries: await existingIds(models.Country),
    Cities: await existingIds(models.City),
  };
  for (const city of await models.City.find({}, { countryCode: 1 }).lean<
    { _id: string; countryCode: string }[]
  >()) {
    cityCountry.set(city._id, city.countryCode);
  }

  for (const sheet of SHEETS) {
    const table = tables.get(sheet.name)!;
    const seen = new Set<string>();
    const docs: Record<string, string>[] = [];

    for (const { row, values } of table.rows) {
      const where = `${table.file} data row ${row}`;
      const empty = sheet.headers.filter((header) => !values[header]);
      if (empty.length > 0) {
        errors.push(`${where}: empty ${empty.join(', ')}`);
        continue;
      }

      const doc = toDocument(sheet.name, values);
      if (seen.has(doc._id)) {
        errors.push(`${where}: duplicate id "${doc._id}"`);
        continue;
      }
      seen.add(doc._id);

      try {
        await new modelFor[sheet.name](doc).validate();
      } catch (error) {
        errors.push(`${where}: ${(error as Error).message}`);
        continue;
      }

      if ('countryCode' in doc && !known.Countries.has(doc.countryCode)) {
        errors.push(`${where}: unknown country_code "${doc.countryCode}"`);
      }
      if ('cityId' in doc) {
        if (!known.Cities.has(doc.cityId)) {
          errors.push(`${where}: unknown city_id "${doc.cityId}"`);
        } else if (
          sheet.name === 'Airports' &&
          cityCountry.get(doc.cityId) !== doc.countryCode
        ) {
          errors.push(
            `${where}: country_code "${doc.countryCode}" differs from city ${doc.cityId} (${cityCountry.get(doc.cityId)})`,
          );
        }
      }

      docs.push(doc);
    }

    // Later sheets may refer to rows of this one.
    if (sheet.name === 'Countries' || sheet.name === 'Cities') {
      docs.forEach((doc) =>
        known[sheet.name as 'Countries' | 'Cities'].add(doc._id),
      );
    }
    if (sheet.name === 'Cities') {
      docs.forEach((doc) => cityCountry.set(doc._id, doc.countryCode));
    }
    documents.set(sheet.name, docs);
  }

  if (errors.length > 0) {
    throw new Error(`reference data rejected:\n  ${errors.join('\n  ')}`);
  }

  for (const sheet of SHEETS) {
    const model = modelFor[sheet.name];
    const docs = documents.get(sheet.name)!;
    if (docs.length > 0) {
      const result = await model.bulkWrite(
        docs.map(({ _id, ...fields }) => ({
          updateOne: {
            filter: { _id },
            update: { $set: fields },
            upsert: true,
          },
        })),
        { ordered: false },
      );
      log(
        `${model.collection.collectionName}: ${result.upsertedCount} inserted, ${result.matchedCount} updated from ${tables.get(sheet.name)!.file}`,
      );
    }

    const fileIds = docs.map((doc) => doc._id);
    const extra = await model.countDocuments({ _id: { $nin: fileIds } });
    if (extra > 0) {
      warn(
        `${model.collection.collectionName}: ${extra} record(s) in the database are not in the file; left untouched`,
      );
    }
  }

  await deriveCityTimeZones(models, documents.get('Cities')!);
};

// A city gets its airports' zone when they all agree; otherwise null (SCHEMA.md §3.2).
const deriveCityTimeZones = async (
  models: ReferenceModels,
  cities: Record<string, string>[],
) => {
  const airports = await models.Airport.find(
    { cityId: { $in: cities.map((city) => city._id) } },
    { cityId: 1, timeZone: 1 },
  ).lean<{ cityId: string; timeZone: string }[]>();

  const zonesByCity = new Map<string, Set<string>>();
  for (const airport of airports) {
    const zones = zonesByCity.get(airport.cityId) ?? new Set<string>();
    zones.add(airport.timeZone);
    zonesByCity.set(airport.cityId, zones);
  }

  const operations = cities.map((city) => {
    const zones = [...(zonesByCity.get(city._id) ?? [])];
    if (zones.length !== 1) {
      warn(
        zones.length === 0
          ? `city ${city._id} has no airports; timeZone set to null`
          : `city ${city._id} airports disagree (${zones.join(', ')}); timeZone set to null`,
      );
    }
    return {
      updateOne: {
        filter: { _id: city._id },
        update: { $set: { timeZone: zones.length === 1 ? zones[0] : null } },
      },
    };
  });
  if (operations.length > 0) {
    await models.City.bulkWrite(operations, { ordered: false });
  }
  log(`cities: time zones derived for ${operations.length} cities`);
};
