import { Types } from 'mongoose';

import { CabinClass } from '../common/enums/shared.enums';
import { getBookingCurrency } from '../config/business.constants';
import { utcToLocalDateTime } from '../modules/flights/utils/flight-time.util';
import {
  AnyModel,
  SeedReport,
  addDays,
  insertManyOnly,
  insertOnly,
  requireIds,
  utcDateString,
} from './seed.utils';

const FLIGHT_DAYS = 30;

const policies = (refundTiers: object[], extraBagMinor: number) => ({
  baggagePolicy: {
    version: 1,
    updatedAt: new Date(),
    allowances: [
      {
        cabinClass: CabinClass.ECONOMY,
        carryOnPieces: 1,
        carryOnKgPerPiece: 7,
        checkedPieces: 1,
        checkedKgPerPiece: 23,
      },
      {
        cabinClass: CabinClass.BUSINESS,
        carryOnPieces: 2,
        carryOnKgPerPiece: 7,
        checkedPieces: 2,
        checkedKgPerPiece: 32,
      },
    ],
    extraBag: {
      priceMinor: extraBagMinor,
      kgPerBag: 23,
      maxExtraBagsPerPassenger: 3,
    },
    description: 'Seeded test baggage policy.',
  },
  cancellationPolicy: {
    version: 1,
    updatedAt: new Date(),
    refundable: true,
    tiers: refundTiers,
    description: 'Seeded test cancellation policy.',
  },
});

const AIRLINES = [
  {
    code: 'DG',
    name: 'Doomigo Air',
    description: 'Seeded test airline.',
    ...policies(
      [
        { minHoursBefore: 72, refundPercent: 100, flatFeeMinor: 0 },
        { minHoursBefore: 24, refundPercent: 50, flatFeeMinor: 2500 },
      ],
      5000,
    ),
  },
  {
    code: 'ZT',
    name: 'Test Sky Airlines',
    description: 'Seeded test airline.',
    ...policies(
      [{ minHoursBefore: 168, refundPercent: 80, flatFeeMinor: 5000 }],
      6500,
    ),
  },
];

// Each route flies daily in both directions; the return uses flightNumber + 1.
const ROUTES = [
  {
    airline: 'DG',
    number: 101,
    from: 'CAI',
    to: 'DXB',
    hourUtc: 6,
    minutes: 210,
    economy: 18000,
    business: 72000,
  },
  {
    airline: 'DG',
    number: 201,
    from: 'CAI',
    to: 'LHR',
    hourUtc: 8,
    minutes: 300,
    economy: 32000,
    business: 125000,
  },
  {
    airline: 'DG',
    number: 301,
    from: 'DXB',
    to: 'LHR',
    hourUtc: 10,
    minutes: 450,
    economy: 41000,
    business: 160000,
  },
  {
    airline: 'ZT',
    number: 401,
    from: 'LHR',
    to: 'JFK',
    hourUtc: 12,
    minutes: 480,
    economy: 48000,
    business: 210000,
  },
  {
    airline: 'ZT',
    number: 501,
    from: 'CDG',
    to: 'FRA',
    hourUtc: 7,
    minutes: 75,
    economy: 9000,
    business: 35000,
  },
  {
    airline: 'ZT',
    number: 601,
    from: 'HND',
    to: 'DXB',
    hourUtc: 14,
    minutes: 660,
    economy: 65000,
    business: 280000,
  },
];

// FLT-04: a cabin with its seats, price and free baggage allowance (matching the airline's
// baggage policy above). Fares as the flights service sets them: adults and children pay the
// cabin price, infants 10% of it.
const cabin = (
  cabinClass: CabinClass,
  capacity: number,
  priceMinor: number,
  freeBagCount: number,
  maxWeightKgPerBag: number,
) => ({
  cabinClass,
  capacity,
  priceMinor,
  fares: {
    adultMinor: priceMinor,
    childMinor: priceMinor,
    infantMinor: Math.floor(priceMinor * 0.1),
  },
  currency: getBookingCurrency(),
  freeBagCount,
  maxWeightKgPerBag,
});

// Each airport's IANA time zone, by IATA code.
const timeZones = async (Airport: AnyModel, codes: string[]) => {
  const airports = await Airport.find({ _id: { $in: codes } })
    .select('timeZone')
    .lean<{ _id: string; timeZone: string }[]>();
  const zones = new Map(airports.map((a) => [a._id, a.timeZone]));
  const missing = codes.filter((code) => !zones.get(code));
  if (missing.length > 0) {
    throw new Error(
      `Airports without a time zone: ${missing.join(', ')}. Load the reference data first.`,
    );
  }
  return zones;
};

/**
 * FLT-03: flights stored before local times existed lack departureLocal, arrivalLocal and
 * departureLocalDate (and their cabins lack priceMinor). Fills them in from the UTC times and the
 * airports' time zones, so the unique index on (airlineId, flightNumber, departureLocalDate) can be
 * built. Runs before the indexes are built; touches only those flights and only adds the missing
 * fields.
 */
export const backfillFlightLocalTimes = async (models: {
  Flight: AnyModel;
  Airport: AnyModel;
}): Promise<number> => {
  const legacy = await models.Flight.collection
    .find({ departureLocalDate: { $exists: false } })
    .project<{
      _id: Types.ObjectId;
      originAirportId: string;
      destinationAirportId: string;
      departureUtc: Date;
      arrivalUtc: Date;
      cabins?: { priceMinor?: number; fares: { adultMinor: number } }[];
    }>({
      originAirportId: 1,
      destinationAirportId: 1,
      departureUtc: 1,
      arrivalUtc: 1,
      cabins: 1,
    })
    .toArray();
  if (legacy.length === 0) return 0;

  const zones = await timeZones(models.Airport, [
    ...new Set(
      legacy.flatMap((f) => [f.originAirportId, f.destinationAirportId]),
    ),
  ]);
  await models.Flight.collection.bulkWrite(
    legacy.map((flight) => {
      const departureLocal = utcToLocalDateTime(
        flight.departureUtc,
        zones.get(flight.originAirportId)!,
      );
      return {
        updateOne: {
          filter: { _id: flight._id, departureLocalDate: { $exists: false } },
          update: {
            $set: {
              departureLocal,
              arrivalLocal: utcToLocalDateTime(
                flight.arrivalUtc,
                zones.get(flight.destinationAirportId)!,
              ),
              departureLocalDate: departureLocal.slice(0, 10),
              cabins: (flight.cabins ?? []).map((c) => ({
                ...c,
                priceMinor: c.priceMinor ?? c.fares.adultMinor,
              })),
            },
          },
        },
      };
    }),
    { ordered: false },
  );
  return legacy.length;
};

export const seedAirlines = async (Airline: AnyModel, report: SeedReport) => {
  const ids: Record<string, Types.ObjectId> = {};
  for (const airline of AIRLINES) {
    ids[airline.code] = (
      await insertOnly(Airline, { code: airline.code }, airline, report)
    )._id;
  }
  return ids;
};

export const seedFlights = async (
  models: { Flight: AnyModel; Airport: AnyModel },
  airlineIds: Record<string, Types.ObjectId>,
  report: SeedReport,
) => {
  const codes = [...new Set(ROUTES.flatMap((route) => [route.from, route.to]))];
  await requireIds(models.Airport, codes, 'flight test data');
  const zones = await timeZones(models.Airport, codes);

  // Rolling window: each run adds days that are missing and leaves the rest alone.
  const today = utcDateString(new Date());
  const items: { filter: Record<string, unknown>; data: object }[] = [];

  for (let day = 1; day <= FLIGHT_DAYS; day++) {
    const date = addDays(today, day);
    for (const route of ROUTES) {
      const legs = [
        {
          number: route.number,
          from: route.from,
          to: route.to,
          hour: route.hourUtc,
        },
        {
          number: route.number + 1,
          from: route.to,
          to: route.from,
          hour: (route.hourUtc + 12) % 24,
        },
      ];
      for (const leg of legs) {
        const airlineId = airlineIds[route.airline];
        const flightNumber = `${route.airline}${leg.number}`;
        const departureUtc = new Date(
          `${date}T${String(leg.hour).padStart(2, '0')}:00:00.000Z`,
        );
        const arrivalUtc = new Date(
          departureUtc.getTime() + route.minutes * 60_000,
        );
        // FLT-03: the times as each airport's clock shows them; the number is unique per
        // airline and local departure date.
        const departureLocal = utcToLocalDateTime(
          departureUtc,
          zones.get(leg.from)!,
        );
        const departureLocalDate = departureLocal.slice(0, 10);
        items.push({
          filter: { airlineId, flightNumber, departureLocalDate },
          data: {
            airlineId,
            flightNumber,
            originAirportId: leg.from,
            destinationAirportId: leg.to,
            departureLocal,
            arrivalLocal: utcToLocalDateTime(arrivalUtc, zones.get(leg.to)!),
            departureLocalDate,
            departureUtc,
            arrivalUtc,
            cabins: [
              cabin(CabinClass.ECONOMY, 150, route.economy, 1, 23),
              cabin(CabinClass.BUSINESS, 20, route.business, 2, 32),
            ],
          },
        });
      }
    }
  }

  await insertManyOnly(models.Flight, items, report);
};
