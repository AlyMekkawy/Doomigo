import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { MAX_PASSENGERS_PER_BOOKING } from '../../../config/business.constants';
import { FlightBookingRequestDto } from './flight-booking-request.dto';

const ID = '507f1f77bcf86cd799439011';
const ID2 = '507f1f77bcf86cd799439012';

const adult = {
  fullName: 'Jane Traveler',
  dateOfBirth: '1990-05-17',
  documentNumber: 'a1234567',
  passengerType: 'ADULT',
};

const body = (overrides: Record<string, unknown> = {}) => ({
  tripType: 'ONE_WAY',
  segments: [{ direction: 'OUTBOUND', flightId: ID, cabinId: ID2 }],
  passengers: [adult],
  ...overrides,
});

// Same options as the app's ValidationPipe (app.setup.ts).
const check = async (payload: object) => {
  const dto = plainToInstance(FlightBookingRequestDto, payload);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const flatten = (list: typeof errors, prefix = ''): string[] =>
    list.flatMap((error) => [
      ...(error.constraints ? [`${prefix}${error.property}`] : []),
      ...flatten(error.children ?? [], `${prefix}${error.property}.`),
    ]);
  return { dto, fields: flatten(errors) };
};

describe('FlightBookingRequestDto (FLT-19, FLT-21, FLT-22)', () => {
  it('accepts a one-way booking for one adult, trimming the name and normalising the document number', async () => {
    const { dto, fields } = await check(
      body({
        passengers: [{ ...adult, fullName: '  Jane Traveler  ' }],
      }),
    );
    expect(fields).toEqual([]);
    expect(dto.passengers[0].fullName).toBe('Jane Traveler');
    expect(dto.passengers[0].documentNumber).toBe('A1234567');
  });

  it('accepts a round trip with extra bags', async () => {
    const { fields } = await check(
      body({
        tripType: 'ROUND_TRIP',
        segments: [
          { direction: 'OUTBOUND', flightId: ID, cabinId: ID2 },
          { direction: 'RETURN', flightId: ID2, cabinId: ID },
        ],
        passengers: [
          {
            ...adult,
            extraBags: [
              { direction: 'OUTBOUND', count: 2, weightKgPerBag: 23 },
              { direction: 'RETURN', count: 1, weightKgPerBag: 10.5 },
            ],
          },
        ],
      }),
    );
    expect(fields).toEqual([]);
  });

  describe('segments must match the trip type', () => {
    it.each([
      ['ONE_WAY with two segments', 'ONE_WAY', ['OUTBOUND', 'RETURN']],
      ['ONE_WAY with only a RETURN', 'ONE_WAY', ['RETURN']],
      ['ROUND_TRIP with one segment', 'ROUND_TRIP', ['OUTBOUND']],
      ['ROUND_TRIP with two OUTBOUND', 'ROUND_TRIP', ['OUTBOUND', 'OUTBOUND']],
      ['no segments', 'ONE_WAY', []],
    ])('rejects %s', async (_label, tripType, directions) => {
      const { fields } = await check(
        body({
          tripType,
          segments: (directions as string[]).map((direction) => ({
            direction,
            flightId: ID,
            cabinId: ID2,
          })),
        }),
      );
      expect(fields).toContain('segments');
    });

    // The review found a 500 here: a prototype key as tripType made the validator throw.
    it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])(
      'rejects tripType %j with a validation error instead of throwing',
      async (tripType) => {
        const { fields } = await check(body({ tripType }));
        expect(fields).toContain('tripType');
      },
    );
  });

  it('rejects malformed flight and cabin ids', async () => {
    const { fields } = await check(
      body({
        segments: [{ direction: 'OUTBOUND', flightId: 'x', cabinId: 'y' }],
      }),
    );
    expect(fields).toEqual(
      expect.arrayContaining(['segments.0.flightId', 'segments.0.cabinId']),
    );
  });

  describe('passengers (FLT-19)', () => {
    it('requires at least one passenger and at most the booking maximum', async () => {
      expect((await check(body({ passengers: [] }))).fields).toContain(
        'passengers',
      );
      const many = Array.from(
        { length: MAX_PASSENGERS_PER_BOOKING + 1 },
        () => adult,
      );
      expect((await check(body({ passengers: many }))).fields).toContain(
        'passengers',
      );
      const max = Array.from(
        { length: MAX_PASSENGERS_PER_BOOKING },
        () => adult,
      );
      expect((await check(body({ passengers: max }))).fields).toEqual([]);
    });

    it.each([
      ['fullName', undefined],
      ['fullName', '   '],
      ['fullName', 'x'.repeat(101)],
      ['dateOfBirth', undefined],
      ['dateOfBirth', '1990-02-30'],
      ['dateOfBirth', '17/05/1990'],
      ['documentNumber', undefined],
      ['documentNumber', 'AB1'],
      ['documentNumber', 'A'.repeat(21)],
      ['documentNumber', 'A12 345'],
      ['passengerType', 'SENIOR'],
      ['passengerType', undefined],
    ])('rejects %s = %j', async (field, value) => {
      const passenger: Record<string, unknown> = { ...adult, [field]: value };
      if (value === undefined) delete passenger[field];
      const { fields } = await check(body({ passengers: [passenger] }));
      expect(fields).toContain(`passengers.0.${field}`);
    });

    it.each([
      ['count', 0],
      ['count', 1.5],
      ['count', 11],
      ['weightKgPerBag', 0],
      ['weightKgPerBag', -5],
      ['weightKgPerBag', 101],
      ['direction', 'SIDEWAYS'],
    ])('rejects an extra-bags %s of %j', async (field, value) => {
      const { fields } = await check(
        body({
          passengers: [
            {
              ...adult,
              extraBags: [
                {
                  direction: 'OUTBOUND',
                  count: 1,
                  weightKgPerBag: 20,
                  [field]: value,
                },
              ],
            },
          ],
        }),
      );
      expect(fields).toContain(`passengers.0.extraBags.0.${field}`);
    });

    it('rejects unknown fields, such as a price or a seat count sent by the client', async () => {
      expect((await check(body({ totalMinor: 1 }))).fields).toContain(
        'totalMinor',
      );
      expect(
        (await check(body({ passengers: [{ ...adult, priceMinor: 1 }] })))
          .fields,
      ).toContain('passengers.0.priceMinor');
    });
  });
});
