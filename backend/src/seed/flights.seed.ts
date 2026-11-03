import { Types } from 'mongoose';

import { CabinClass } from '../common/enums/shared.enums';
import { getBookingCurrency } from '../config/business.constants';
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

const cabin = (
  cabinClass: CabinClass,
  capacity: number,
  adultMinor: number,
) => ({
  cabinClass,
  capacity,
  fares: {
    adultMinor,
    childMinor: Math.round(adultMinor * 0.75),
    infantMinor: Math.round(adultMinor * 0.1),
  },
  currency: getBookingCurrency(),
});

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
  await requireIds(
    models.Airport,
    [...new Set(ROUTES.flatMap((route) => [route.from, route.to]))],
    'flight test data',
  );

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
        items.push({
          filter: { airlineId, flightNumber, departureUtc },
          data: {
            airlineId,
            flightNumber,
            originAirportId: leg.from,
            destinationAirportId: leg.to,
            departureUtc,
            arrivalUtc,
            cabins: [
              cabin(CabinClass.ECONOMY, 150, route.economy),
              cabin(CabinClass.BUSINESS, 20, route.business),
            ],
          },
        });
      }
    }
  }

  await insertManyOnly(models.Flight, items, report);
};
