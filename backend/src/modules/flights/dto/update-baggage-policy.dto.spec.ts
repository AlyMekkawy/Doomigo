import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import {
  MAX_AMOUNT_MINOR,
  MAX_FREE_BAGS,
} from '../../../config/business.constants';
import { UpdateBaggagePolicyDto } from './update-baggage-policy.dto';

const fieldsOf = async (payload: object) => {
  const errors = await validate(
    plainToInstance(UpdateBaggagePolicyDto, payload),
    { whitelist: true, forbidNonWhitelisted: true },
  );
  return errors.map((error) => error.property);
};

// FLT-08: "a price per extra bag (>0) and a maximum number of extra bags per passenger (>=0)".
describe('UpdateBaggagePolicyDto (FLT-08)', () => {
  it('accepts a price > 0 and a maximum >= 0, including the boundaries', async () => {
    expect(
      await fieldsOf({ extraBagPriceMinor: 1, maxExtraBagsPerPassenger: 0 }),
    ).toEqual([]);
    expect(
      await fieldsOf({
        extraBagPriceMinor: MAX_AMOUNT_MINOR,
        maxExtraBagsPerPassenger: MAX_FREE_BAGS,
      }),
    ).toEqual([]);
  });

  it.each([0, -1, 1.5, '5000', MAX_AMOUNT_MINOR + 1, null])(
    'rejects extraBagPriceMinor %j',
    async (value) => {
      expect(
        await fieldsOf({
          extraBagPriceMinor: value,
          maxExtraBagsPerPassenger: 1,
        }),
      ).toEqual(['extraBagPriceMinor']);
    },
  );

  it.each([-1, 0.5, '2', MAX_FREE_BAGS + 1, null])(
    'rejects maxExtraBagsPerPassenger %j',
    async (value) => {
      expect(
        await fieldsOf({
          extraBagPriceMinor: 100,
          maxExtraBagsPerPassenger: value,
        }),
      ).toEqual(['maxExtraBagsPerPassenger']);
    },
  );

  it("requires both fields and rejects unknown ones (e.g. a weight: it is the cabin's, FLT-08)", async () => {
    expect((await fieldsOf({})).sort()).toEqual([
      'extraBagPriceMinor',
      'maxExtraBagsPerPassenger',
    ]);
    expect(
      await fieldsOf({
        extraBagPriceMinor: 100,
        maxExtraBagsPerPassenger: 1,
        kgPerBag: 23,
      }),
    ).toEqual(['kgPerBag']);
  });
});
