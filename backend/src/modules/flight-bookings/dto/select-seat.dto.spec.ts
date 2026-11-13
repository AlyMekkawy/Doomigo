import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { SelectSeatDto } from './select-seat.dto';

const ID = '507f1f77bcf86cd799439011';

// Same options as the app's ValidationPipe (app.setup.ts).
const check = async (payload: object) => {
  const dto = plainToInstance(SelectSeatDto, payload);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((error) => error.property) };
};

const body = (overrides: Record<string, unknown> = {}) => ({
  passengerId: ID,
  direction: 'OUTBOUND',
  seat: '14C',
  ...overrides,
});

describe('SelectSeatDto (FLT-28)', () => {
  it('accepts a passenger, a direction and a seat, trimming and uppercasing the seat', async () => {
    const { dto, fields } = await check(body({ seat: ' 14c ' }));

    expect(fields).toEqual([]);
    expect(dto.seat).toBe('14C');
  });

  it('requires every field', async () => {
    const { fields } = await check({});

    expect(fields.sort()).toEqual(['direction', 'passengerId', 'seat']);
  });

  it('rejects a malformed passenger id or an unknown direction', async () => {
    expect((await check(body({ passengerId: 'abc' }))).fields).toEqual([
      'passengerId',
    ]);
    expect((await check(body({ direction: 'INBOUND' }))).fields).toEqual([
      'direction',
    ]);
  });

  it.each(['0A', '01A', '1000A', 'A1', '14', 'C', '', '14CC', 14])(
    'rejects the seat %p',
    async (seat) => {
      expect((await check(body({ seat }))).fields).toEqual(['seat']);
    },
  );

  it('rejects unknown fields, such as a cabin chosen by the client', async () => {
    expect((await check(body({ cabinId: ID }))).fields).toEqual(['cabinId']);
  });
});
