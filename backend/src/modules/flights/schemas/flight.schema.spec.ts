import { Model, Types } from 'mongoose';

import { CabinClass } from '../../../common/enums/shared.enums';
import { FlightStatus } from '../flights.enums';
import { FlightDocument, FlightSchema } from './flight.schema';

describe('FlightSchema', () => {
  let flightModel: Model<FlightDocument>;

  beforeAll(async () => {
    // Use mongoose.model directly for schema validation tests
    const mongoose = await import('mongoose');
    flightModel = (mongoose.models.FlightTest ??
      mongoose.model(
        'FlightTest',
        FlightSchema,
      )) as unknown as Model<FlightDocument>;
  });

  const validFlightData = () => ({
    airlineId: new Types.ObjectId(),
    flightNumber: 'MS777',
    originAirportId: 'CAI',
    destinationAirportId: 'LHR',
    departureLocal: '2026-11-20T10:00',
    arrivalLocal: '2026-11-20T14:30',
    departureLocalDate: '2026-11-20',
    departureUtc: new Date('2026-11-20T08:00:00Z'),
    arrivalUtc: new Date('2026-11-20T14:30:00Z'),
    status: FlightStatus.SCHEDULED,
    cabins: [
      {
        cabinClass: CabinClass.ECONOMY,
        capacity: 150,
        seatsAvailable: 150,
        heldCount: 0,
        confirmedCount: 0,
        priceMinor: 25000,
        fares: {
          adultMinor: 25000,
          childMinor: 25000,
          infantMinor: 2500,
        },
        currency: 'USD',
        freeBagCount: 1,
        maxWeightKgPerBag: 23,
      },
    ],
  });

  it('validates a correct flight document', async () => {
    const doc = new flightModel(validFlightData());
    await expect(doc.validate()).resolves.toBeUndefined();
    expect(doc.status).toBe(FlightStatus.SCHEDULED);
    expect(doc.cabins[0].seatsAvailable).toBe(150);
  });

  it('rejects identical origin and destination airport', async () => {
    const doc = new flightModel({
      ...validFlightData(),
      destinationAirportId: 'CAI',
    });
    await expect(doc.validate()).rejects.toThrow();
  });

  it('rejects arrival time <= departure time in UTC', async () => {
    const doc = new flightModel({
      ...validFlightData(),
      arrivalUtc: new Date('2026-11-20T07:00:00Z'),
    });
    await expect(doc.validate()).rejects.toThrow(
      /arrivalUtc must be after departureUtc/,
    );
  });

  it('rejects duplicate cabin classes on the same flight', async () => {
    const data = validFlightData();
    data.cabins.push({
      cabinClass: CabinClass.ECONOMY,
      capacity: 50,
      seatsAvailable: 50,
      heldCount: 0,
      confirmedCount: 0,
      priceMinor: 30000,
      fares: {
        adultMinor: 30000,
        childMinor: 30000,
        infantMinor: 3000,
      },
      currency: 'USD',
      freeBagCount: 1,
      maxWeightKgPerBag: 23,
    });
    const doc = new flightModel(data);
    await expect(doc.validate()).rejects.toThrow(
      /cabins allows one entry per cabinClass/,
    );
  });

  it('rejects cabin where capacity does not equal seatsAvailable + heldCount + confirmedCount', async () => {
    const data = validFlightData();
    data.cabins[0].seatsAvailable = 140; // 140 + 0 + 0 !== 150
    const doc = new flightModel(data);
    await expect(doc.validate()).rejects.toThrow(
      /capacity must equal seatsAvailable \+ heldCount \+ confirmedCount/,
    );
  });

  it('rejects mismatched departureLocalDate and departureLocal', async () => {
    const doc = new flightModel({
      ...validFlightData(),
      departureLocalDate: '2026-11-21',
    });
    await expect(doc.validate()).rejects.toThrow(
      /departureLocalDate must match the date portion of departureLocal/,
    );
  });

  it('supports DEPARTED flight status', async () => {
    const doc = new flightModel({
      ...validFlightData(),
      status: FlightStatus.DEPARTED,
    });
    await expect(doc.validate()).resolves.toBeUndefined();
    expect(doc.status).toBe(FlightStatus.DEPARTED);
  });
});
