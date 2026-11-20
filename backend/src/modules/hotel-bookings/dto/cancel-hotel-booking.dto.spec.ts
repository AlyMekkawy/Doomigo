import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { CancelHotelBookingDto } from './cancel-hotel-booking.dto';

const check = async (plain: Record<string, unknown>) => {
  const errors = await validate(plainToInstance(CancelHotelBookingDto, plain), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return errors.map((error) => error.property);
};

// HTL-21: the guest confirms, and sends back the refund they were shown.
describe('CancelHotelBookingDto (HTL-21)', () => {
  it.each([0, 15000])(
    'accepts confirm: true and expectedRefundMinor %i',
    async (amount) => {
      expect(
        await check({ confirm: true, expectedRefundMinor: amount }),
      ).toEqual([]);
    },
  );

  it.each([
    [{ expectedRefundMinor: 0 }, 'confirm'],
    [{ confirm: false, expectedRefundMinor: 0 }, 'confirm'],
    [{ confirm: 'true', expectedRefundMinor: 0 }, 'confirm'],
    [{ confirm: true }, 'expectedRefundMinor'],
    [{ confirm: true, expectedRefundMinor: -1 }, 'expectedRefundMinor'],
    [{ confirm: true, expectedRefundMinor: 10.5 }, 'expectedRefundMinor'],
    [{ confirm: true, expectedRefundMinor: '100' }, 'expectedRefundMinor'],
    [{ confirm: true, expectedRefundMinor: 0, rooms: ['r1'] }, 'rooms'],
  ])('rejects %j on %s', async (body, field) => {
    expect(await check(body)).toEqual([field]);
  });
});
