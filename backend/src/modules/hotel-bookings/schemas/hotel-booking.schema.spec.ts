import { Model, Types } from 'mongoose';

import {
  HotelBookingDocument,
  HotelBookingSchema,
} from './hotel-booking.schema';

// HTL-16: the reservation's own invariants, checked whatever code writes it.
describe('HotelBookingSchema (HTL-16)', () => {
  let model: Model<HotelBookingDocument>;

  beforeAll(async () => {
    const mongoose = await import('mongoose');
    model = (mongoose.models.HotelBookingTest ??
      mongoose.model(
        'HotelBookingTest',
        HotelBookingSchema,
      )) as unknown as Model<HotelBookingDocument>;
  });

  const room = (fields: Record<string, unknown> = {}) => ({
    roomId: new Types.ObjectId(),
    roomNumber: '101',
    roomType: 'DOUBLE',
    maxOccupancy: 2,
    adults: 2,
    childAges: [],
    pricePerNightMinor: 10000,
    nights: [
      { localDate: '2099-01-01', priceMinor: 10000 },
      { localDate: '2099-01-02', priceMinor: 10000 },
    ],
    subtotalMinor: 20000,
    ...fields,
  });

  const reservation = (
    rooms: ReturnType<typeof room>[],
    fields: Record<string, unknown> = {},
  ) => ({
    userId: new Types.ObjectId(),
    hotelId: new Types.ObjectId(),
    rooms,
    checkInDate: '2099-01-01',
    checkOutDate: '2099-01-03',
    nightCount: 2,
    guestCount: rooms.reduce(
      (sum, each) => sum + each.adults + (each.childAges as number[]).length,
      0,
    ),
    holdExpiresAt: new Date(),
    priceSnapshot: {
      currency: 'USD',
      totalMinor: rooms.reduce((sum, each) => sum + each.subtotalMinor, 0),
    },
    ...fields,
  });

  const errorsOf = async (data: Record<string, unknown>) => {
    try {
      await new model(data).validate();
      return [];
    } catch (error) {
      return Object.keys((error as { errors: object }).errors);
    }
  };

  it('accepts rooms within their occupancy, with an adult', async () => {
    expect(
      await errorsOf(
        reservation([room(), room({ adults: 0, childAges: [4, 17] })]),
      ),
    ).toEqual([]);
  });

  it('rejects a room whose guests exceed its maxOccupancy, even if another room has space', async () => {
    const errors = await errorsOf(
      reservation([
        room({ maxOccupancy: 4, adults: 1 }),
        room({ adults: 2, childAges: [3] }),
      ]),
    );

    expect(errors).toContain('rooms.1');
  });

  it('rejects a room with no guest and a reservation with no adult', async () => {
    expect(
      await errorsOf(reservation([room(), room({ adults: 0 })])),
    ).toContain('rooms.1');
    expect(
      await errorsOf(reservation([room({ adults: 0, childAges: [5] })])),
    ).toContain('rooms');
  });

  it('rejects a child aged 18', async () => {
    const errors = await errorsOf(
      reservation([room({ adults: 1, childAges: [18] })]),
    );

    expect(errors.some((path) => path.startsWith('rooms.0.childAges'))).toBe(
      true,
    );
  });

  it('rejects a guestCount that does not match the rooms', async () => {
    expect(await errorsOf(reservation([room()], { guestCount: 3 }))).toContain(
      'guestCount',
    );
  });

  it('rejects a subtotal that is not nights x the price per night, and a wrong total', async () => {
    expect(
      await errorsOf(reservation([room({ subtotalMinor: 19000 })])),
    ).toContain('rooms.0.subtotalMinor');
    expect(
      await errorsOf(
        reservation([room()], {
          priceSnapshot: { currency: 'USD', totalMinor: 1 },
        }),
      ),
    ).toContain('priceSnapshot.totalMinor');
  });
});
