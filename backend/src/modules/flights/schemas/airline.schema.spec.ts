import mongoose from 'mongoose';

import { Airline, AirlineSchema } from './airline.schema';

describe('AirlineSchema (FLT-01)', () => {
  let AirlineModel: mongoose.Model<Airline>;

  beforeAll(() => {
    AirlineModel =
      mongoose.models.AirlineTest ||
      mongoose.model<Airline>('AirlineTest', AirlineSchema);
  });

  it('validates a valid airline document with defaults', async () => {
    const doc = new AirlineModel({
      name: 'EgyptAir',
      code: 'MS',
    });

    await expect(doc.validate()).resolves.toBeUndefined();
    expect(doc.name).toBe('EgyptAir');
    expect(doc.code).toBe('MS');
    expect(doc.isActive).toBe(true);
    expect(doc.logo).toBeNull();
    expect(doc.baggagePolicy).toBeNull();
    expect(doc.cancellationPolicy).toBeNull();
  });

  it('requires name and code', async () => {
    const doc = new AirlineModel({});
    await expect(doc.validate()).rejects.toThrow();
  });

  it('enforces 2-character uppercase alphanumeric code', async () => {
    const invalidCodes = ['M', 'MSA', 'M#', '1@'];
    for (const code of invalidCodes) {
      const doc = new AirlineModel({ name: 'Test Airline', code });
      await expect(doc.validate()).rejects.toThrow();
    }

    const validCodes = ['MS', '2A', 'B3', '99'];
    for (const code of validCodes) {
      const doc = new AirlineModel({ name: 'Test Airline', code });
      await expect(doc.validate()).resolves.toBeUndefined();
    }
  });

  it('trims whitespace and enforces string lengths', () => {
    const doc = new AirlineModel({
      name: '  Emirates  ',
      code: 'EK',
      description: '  Leading international airline  ',
    });

    expect(doc.name).toBe('Emirates');
    expect(doc.description).toBe('Leading international airline');
  });

  it('defines unique index on code and index on name', () => {
    const indexes = AirlineSchema.indexes();
    const codeIndex = indexes.find(
      ([fields]) => fields && (fields as Record<string, unknown>).code === 1,
    );
    const nameIndex = indexes.find(
      ([fields]) => fields && (fields as Record<string, unknown>).name === 1,
    );

    expect(codeIndex).toBeDefined();
    expect(codeIndex?.[1]).toEqual(expect.objectContaining({ unique: true }));
    expect(nameIndex).toBeDefined();
  });

  it('toJSON transform removes __v', () => {
    const doc = new AirlineModel({
      name: 'EgyptAir',
      code: 'MS',
    });
    const json = doc.toJSON() as Record<string, unknown>;

    expect(json.__v).toBeUndefined();
    expect(json.name).toBe('EgyptAir');
    expect(json.code).toBe('MS');
  });
});
