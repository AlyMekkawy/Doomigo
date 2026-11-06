import { Types } from 'mongoose';

import { getBookingCurrency } from '../config/business.constants';
import { RoomStatus } from '../modules/hotels/hotels.enums';
import {
  AnyModel,
  SeedReport,
  addDays,
  insertManyOnly,
  insertOnly,
  localDateInZone,
  requireIds,
  seedId,
} from './seed.utils';

const AVAILABILITY_DAYS = 60;

const HOTELS = [
  {
    key: 'cairo',
    name: 'Nile View Test Hotel',
    address: '1 Corniche El Nil, Cairo',
    starRating: 4,
    amenities: ['wifi', 'pool', 'breakfast'],
    nightlyMinor: 9000,
  },
  {
    key: 'dubai',
    name: 'Marina Test Suites',
    address: '10 Marina Walk, Dubai',
    starRating: 5,
    amenities: ['wifi', 'pool', 'gym', 'parking'],
    nightlyMinor: 21000,
  },
  {
    key: 'paris',
    name: 'Rive Gauche Test Inn',
    address: '5 Rue de Seine, Paris',
    starRating: 3,
    amenities: ['wifi', 'breakfast'],
    nightlyMinor: 14000,
  },
];

const ROOMS = [
  {
    roomNumber: '101',
    roomType: 'DOUBLE',
    maxOccupancy: 2,
    bedCount: 1,
    bedConfiguration: '1 queen',
    priceFactor: 1,
  },
  {
    roomNumber: '102',
    roomType: 'DOUBLE',
    maxOccupancy: 2,
    bedCount: 1,
    bedConfiguration: '1 queen',
    priceFactor: 1,
  },
  {
    roomNumber: '103',
    roomType: 'TWIN',
    maxOccupancy: 2,
    bedCount: 2,
    bedConfiguration: '2 single',
    priceFactor: 1,
  },
  {
    roomNumber: '201',
    roomType: 'SUITE',
    maxOccupancy: 4,
    bedCount: 2,
    bedConfiguration: '1 king + sofa bed',
    priceFactor: 2.5,
  },
];

const cancellationPolicy = () => ({
  version: 1,
  updatedAt: new Date(),
  refundable: true,
  tiers: [
    { minHoursBefore: 48, refundPercent: 100, flatFeeMinor: 0 },
    { minHoursBefore: 24, refundPercent: 50, flatFeeMinor: 0 },
  ],
  description:
    'Seeded test policy: free cancellation up to 48 hours before check-in.',
});

export const seedHotels = async (
  models: {
    Hotel: AnyModel;
    Room: AnyModel;
    RoomAvailability: AnyModel;
    City: AnyModel;
  },
  report: SeedReport,
) => {
  const cityIds = HOTELS.map((hotel) => hotel.key);
  await requireIds(models.City, cityIds, 'hotel test data');
  const cities = await models.City.find(
    { _id: { $in: cityIds } },
    { timeZone: 1 },
  ).lean<{ _id: string; timeZone: string | null }[]>();
  const zoneByCity = new Map(cities.map((city) => [city._id, city.timeZone]));

  const hotelIds: Record<string, Types.ObjectId> = {};
  for (const { key, nightlyMinor, ...hotel } of HOTELS) {
    const timeZone = zoneByCity.get(key);
    if (!timeZone) {
      throw new Error(
        `hotel test data needs a time zone for city ${key}; it has no single airport zone`,
      );
    }

    const seededId = seedId(`hotel:${key}`);
    const hotelId = (
      await insertOnly(
        models.Hotel,
        { _id: seededId },
        {
          _id: seededId,
          ...hotel,
          cityId: key,
          description: 'Seeded test hotel.',
          timeZone,
          checkInTime: '14:00',
          checkOutTime: '12:00',
          cancellationPolicy: cancellationPolicy(),
          houseRules: 'No smoking. Quiet hours 22:00 to 07:00.',
        },
        report,
      )
    )._id;
    hotelIds[key] = hotelId;

    for (const { priceFactor, ...room } of ROOMS) {
      await insertOnly(
        models.Room,
        { hotelId, roomNumber: room.roomNumber },
        {
          ...room,
          hotelId,
          amenities: ['air conditioning', 'tv'],
          basePriceMinor: Math.round(nightlyMinor * priceFactor),
          currency: getBookingCurrency(),
        },
        report,
      );
    }
  }

  await seedAvailability(models, Object.values(hotelIds), report);
  return hotelIds;
};

// Uses the stored hotel and room values, so edits made through the API are respected.
const seedAvailability = async (
  models: { Hotel: AnyModel; Room: AnyModel; RoomAvailability: AnyModel },
  hotelIds: Types.ObjectId[],
  report: SeedReport,
) => {
  const hotels = await models.Hotel.find(
    { _id: { $in: hotelIds } },
    { timeZone: 1 },
  ).lean<{ _id: Types.ObjectId; timeZone: string }[]>();
  const items: { filter: Record<string, unknown>; data: object }[] = [];

  for (const hotel of hotels) {
    const rooms = await models.Room.find({
      hotelId: hotel._id,
      status: RoomStatus.ACTIVE,
    }).lean<
      { _id: Types.ObjectId; basePriceMinor: number; currency: string }[]
    >();
    const today = localDateInZone(new Date(), hotel.timeZone);

    for (const room of rooms) {
      for (let day = 0; day < AVAILABILITY_DAYS; day++) {
        const localDate = addDays(today, day);
        items.push({
          filter: { roomId: room._id, localDate },
          data: {
            roomId: room._id,
            hotelId: hotel._id,
            localDate,
            priceMinor: room.basePriceMinor,
            currency: room.currency,
          },
        });
      }
    }
  }

  await insertManyOnly(models.RoomAvailability, items, report);
};
