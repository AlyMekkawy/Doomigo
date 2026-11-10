import { plainToInstance } from 'class-transformer';
import { ValidationError, validate } from 'class-validator';

import { toFieldErrors } from '../../../app.setup';
import { CreateFlightHoldDto } from './create-flight-hold.dto';

const FLIGHT = '672d2427a1b2c3d4e5f6a7b8';
const CABIN = '672d2427a1b2c3d4e5f6a7b9';
const RETURN_FLIGHT = '672d2427a1b2c3d4e5f6a7ba';

const outbound = { direction: 'OUTBOUND', flightId: FLIGHT, cabinId: CABIN };
const inbound = {
  direction: 'RETURN',
  flightId: RETURN_FLIGHT,
  cabinId: CABIN,
};
const valid = {
  tripType: 'ONE_WAY',
  items: [outbound],
  passengerCounts: { adults: 2, children: 1, infants: 1 },
};

// Mirrors the global ValidationPipe (transform: true, whitelist, forbidNonWhitelisted).
const fieldsOf = async (body: Record<string, unknown>) => {
  const errors: ValidationError[] = await validate(
    plainToInstance(CreateFlightHoldDto, body),
    { whitelist: true, forbidNonWhitelisted: true },
  );
  return Object.keys(toFieldErrors(errors));
};

describe('CreateFlightHoldDto (FLT-22)', () => {
  it('accepts a one-way and a round-trip hold', async () => {
    expect(await fieldsOf(valid)).toEqual([]);
    expect(
      await fieldsOf({
        ...valid,
        tripType: 'ROUND_TRIP',
        items: [inbound, outbound],
      }),
    ).toEqual([]);
  });

  it.each([
    ['ONE_WAY with two items', 'ONE_WAY', [outbound, inbound]],
    ['ONE_WAY with only a RETURN item', 'ONE_WAY', [inbound]],
    ['ROUND_TRIP with one item', 'ROUND_TRIP', [outbound]],
    ['ROUND_TRIP with two OUTBOUND items', 'ROUND_TRIP', [outbound, outbound]],
    ['no items', 'ONE_WAY', []],
  ])('rejects %s on items', async (_label, tripType, items) => {
    expect(await fieldsOf({ ...valid, tripType, items })).toContain('items');
  });

  it('rejects an unknown trip type, bad ids and an unknown direction', async () => {
    expect(await fieldsOf({ ...valid, tripType: 'MULTI_CITY' })).toEqual([
      'tripType',
    ]);
    expect(
      await fieldsOf({
        ...valid,
        items: [{ ...outbound, flightId: 'nope', cabinId: 'x' }],
      }),
    ).toEqual(['items.0.flightId', 'items.0.cabinId']);
    expect(
      await fieldsOf({ ...valid, items: [{ ...outbound, direction: 'UP' }] }),
    ).toEqual(expect.arrayContaining(['items.0.direction']));
  });

  it.each([
    ['no adult', { adults: 0, children: 1, infants: 0 }, 'adults'],
    [
      'more infants than adults',
      { adults: 1, children: 0, infants: 2 },
      'infants',
    ],
    [
      'more than 9 passengers',
      { adults: 5, children: 3, infants: 2 },
      'adults',
    ],
    ['a fractional count', { adults: 1.5, children: 0, infants: 0 }, 'adults'],
    ['a negative count', { adults: 1, children: -1, infants: 0 }, 'children'],
    ['a missing count', { adults: 1, children: 0 }, 'infants'],
  ])('rejects %s', async (_label, passengerCounts, field) => {
    expect(await fieldsOf({ ...valid, passengerCounts })).toEqual([
      `passengerCounts.${field}`,
    ]);
  });

  it('accepts exactly 9 passengers', async () => {
    expect(
      await fieldsOf({
        ...valid,
        passengerCounts: { adults: 4, children: 3, infants: 2 },
      }),
    ).toEqual([]);
  });

  it('requires passengerCounts and rejects client-supplied fields', async () => {
    expect(await fieldsOf({ ...valid, passengerCounts: undefined })).toEqual([
      'passengerCounts',
    ]);
    expect(
      await fieldsOf({ ...valid, userId: FLIGHT, expiresAt: '2030-01-01' }),
    ).toEqual(['userId', 'expiresAt']);
    expect(
      await fieldsOf({ ...valid, items: [{ ...outbound, seatCount: 1 }] }),
    ).toEqual(['items.0.seatCount']);
  });
});
