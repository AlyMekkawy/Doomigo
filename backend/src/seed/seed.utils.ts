import { createHash } from 'node:crypto';
import { Model, Types } from 'mongoose';

export type AnyModel = Model<any>;

export const log = (message: string) => console.log(`[seed] ${message}`);
export const warn = (message: string) =>
  console.warn(`[seed] WARNING: ${message}`);

// Stable ObjectId for a seed key, so re-runs address the same document.
export const seedId = (key: string) =>
  new Types.ObjectId(
    createHash('sha1').update(`doomigo-seed:${key}`).digest('hex').slice(0, 24),
  );

interface Tally {
  inserted: number;
  existing: number;
  conflicts: number;
}

export class SeedReport {
  private readonly tallies = new Map<string, Tally>();

  add(collection: string, change: Partial<Tally>) {
    const tally = this.tallies.get(collection) ?? {
      inserted: 0,
      existing: 0,
      conflicts: 0,
    };
    tally.inserted += change.inserted ?? 0;
    tally.existing += change.existing ?? 0;
    tally.conflicts += change.conflicts ?? 0;
    this.tallies.set(collection, tally);
  }

  print() {
    for (const [collection, tally] of this.tallies) {
      const conflicts = tally.conflicts
        ? `, ${tally.conflicts} skipped (duplicate key)`
        : '';
      log(
        `${collection}: ${tally.inserted} inserted, ${tally.existing} already present${conflicts}`,
      );
    }
  }
}

const DUPLICATE_KEY = 11000;

const isDuplicateKey = (error: unknown) =>
  (error as { code?: number })?.code === DUPLICATE_KEY;

// Validates against the schema and returns the plain document to insert.
export const prepare = async (model: AnyModel, data: object) => {
  const doc = new model(data);
  await doc.validate();
  const plain: Record<string, unknown> = doc.toObject({
    depopulate: true,
    virtuals: false,
  });
  // These writes skip Mongoose timestamps so existing documents keep their updatedAt.
  if (model.schema.options.timestamps === true) {
    const now = new Date();
    plain.createdAt = now;
    plain.updatedAt = now;
  }
  return plain;
};

// Upsert with $setOnInsert: inserts when missing and never modifies an existing document.
export const insertOnly = async (
  model: AnyModel,
  filter: Record<string, unknown>,
  data: object,
  report: SeedReport,
): Promise<{ _id: Types.ObjectId; inserted: boolean }> => {
  const plain = await prepare(model, data);
  const upsert = () =>
    model.findOneAndUpdate(
      filter,
      { $setOnInsert: plain },
      {
        upsert: true,
        returnDocument: 'after',
        timestamps: false,
        includeResultMetadata: true,
        projection: { _id: 1 },
      },
    );

  let result;
  try {
    result = await upsert();
  } catch (error) {
    // A concurrent run inserted the same document first; the retry matches it.
    if (!isDuplicateKey(error)) {
      throw error;
    }
    result = await upsert();
  }

  const inserted = !result.lastErrorObject?.updatedExisting;
  report.add(model.collection.collectionName, {
    inserted: inserted ? 1 : 0,
    existing: inserted ? 0 : 1,
  });
  return { _id: result.value!._id as Types.ObjectId, inserted };
};

// Bulk variant of insertOnly for large sets such as flights and availability.
export const insertManyOnly = async (
  model: AnyModel,
  items: { filter: Record<string, unknown>; data: object }[],
  report: SeedReport,
) => {
  const operations = await Promise.all(
    items.map(async ({ filter, data }) => ({
      updateOne: {
        filter,
        update: { $setOnInsert: await prepare(model, data) },
        upsert: true,
        timestamps: false,
      },
    })),
  );
  const collection = model.collection.collectionName;

  try {
    const result = await model.bulkWrite(operations, { ordered: false });
    report.add(collection, {
      inserted: result.upsertedCount,
      existing: result.matchedCount,
    });
  } catch (error) {
    const writeErrors =
      (error as { writeErrors?: { code: number }[] }).writeErrors ?? [];
    if (
      writeErrors.length === 0 ||
      writeErrors.some((writeError) => writeError.code !== DUPLICATE_KEY)
    ) {
      throw error;
    }
    const result = (
      error as { result?: { upsertedCount: number; matchedCount: number } }
    ).result;
    report.add(collection, {
      inserted: result?.upsertedCount ?? 0,
      existing: result?.matchedCount ?? 0,
      conflicts: writeErrors.length,
    });
  }
};

export const utcDateString = (date: Date) => date.toISOString().slice(0, 10);

export const localDateInZone = (instant: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);

export const addDays = (date: string, days: number) => {
  const shifted = new Date(`${date}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return utcDateString(shifted);
};

// Fails with one clear message if the test data refers to ids the dataset lacks.
export const requireIds = async (
  model: AnyModel,
  ids: string[],
  context: string,
) => {
  const found = await model
    .find({ _id: { $in: ids } }, { _id: 1 })
    .lean<{ _id: string }[]>();
  const foundIds = new Set(found.map((doc) => doc._id));
  const missing = ids.filter((id) => !foundIds.has(id));
  if (missing.length > 0) {
    throw new Error(
      `${context} needs ${model.modelName} ids missing from the reference data: ${missing.join(', ')}`,
    );
  }
};
