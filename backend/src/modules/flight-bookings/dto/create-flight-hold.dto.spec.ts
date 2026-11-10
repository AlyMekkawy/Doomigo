import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { CreateFlightHoldDto } from './create-flight-hold.dto';

const FLIGHT = '665f1c2e8b3a4d5e6f708192';
const CABIN = '665f1c2e8b3a4d5e6f708193';
const outbound = { direction: 'OUTBOUND', flightId: FLIGHT, cabinId: CABIN };
const inbound = { ...outbound, direction: 'RETURN' };
const counts = { adults: 1, children: 0, infants: 0 };

// The paths of every failed constraint, nested ones as "parent.child".
const errorPaths = async (body: Record<string, unknown>) => {
  const errors = await validate(plainToInstance(CreateFlightHoldDto, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const paths: string[] = [];
  const walk = (list: typeof errors, prefix: string) => {
    for (const error of list) {
      const path = prefix ? `${prefix}.${error.property}` : error.property;
      if (error.constraints) paths.push(path);
      walk(error.children ?? [], path);
    }
  };
  walk(errors, '');
  return paths;
};

describe('CreateFlightHoldDto (FLT-22)', () => {
  it('accepts a one-way and a round trip', async () => {
    expect(
      await errorPaths({
        tripType: 'ONE_WAY',
        items: [outbound],
        passengerCounts: counts,
      }),
    ).toEqual([]);
    expect(
      await errorPaths({
        tripType: 'ROUND_TRIP',
        items: [inbound, outbound],
        passengerCounts: { adults: 2, children: 3, infants: 2 },
      }),
    ).toEqual([]);
  });

  it.each([
    ['ONE_WAY', [outbound, inbound]],
    ['ONE_WAY', [inbound]],
    ['ROUND_TRIP', [outbound]],
    ['ROUND_TRIP', [outbound, outbound]],
  ])('rejects %s with items %j', async (tripType, items) => {
    expect(
      await errorPaths({ tripType, items, passengerCounts: counts }),
    ).toContain('items');
  });

  it('rejects malformed ids and directions', async () => {
    const paths = await errorPaths({
      tripType: 'ONE_WAY',
      items: [{ direction: 'SIDEWAYS', flightId: 'x', cabinId: 'y' }],
      passengerCounts: counts,
    });
    expect(paths).toEqual(
      expect.arrayContaining([
        'items.0.direction',
        'items.0.flightId',
        'items.0.cabinId',
      ]),
    );
  });

  it.each([
    [{ adults: 0, children: 1, infants: 0 }, 'passengerCounts.adults'],
    [{ adults: 1, children: 0, infants: 2 }, 'passengerCounts.infants'],
    [{ adults: 5, children: 5, infants: 0 }, 'passengerCounts.infants'],
    [{ adults: 1.5, children: 0, infants: 0 }, 'passengerCounts.adults'],
    [{ adults: 1, children: -1, infants: 0 }, 'passengerCounts.children'],
  ])('rejects passenger counts %j', async (passengerCounts, path) => {
    expect(
      await errorPaths({
        tripType: 'ONE_WAY',
        items: [outbound],
        passengerCounts,
      }),
    ).toContain(path);
  });

  it('requires passengerCounts and rejects client-sent seat counts', async () => {
    expect(
      await errorPaths({ tripType: 'ONE_WAY', items: [outbound] }),
    ).toContain('passengerCounts');
    expect(
      await errorPaths({
        tripType: 'ONE_WAY',
        items: [{ ...outbound, seatCount: 1 }],
        passengerCounts: counts,
      }),
    ).toContain('items.0.seatCount');
  });
});
