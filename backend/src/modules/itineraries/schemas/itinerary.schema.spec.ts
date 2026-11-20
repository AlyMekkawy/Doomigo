import { model, Types } from 'mongoose';

import {
  MAX_AMOUNT_MINOR,
  MAX_BUDGET_ENTRIES_PER_DAY,
  MAX_BUDGET_ENTRY_DESCRIPTION_LENGTH,
} from '../../../config/business.constants';
import { BudgetCategory } from '../itineraries.enums';
import { Itinerary, ItinerarySchema } from './itinerary.schema';

describe('ItinerarySchema budget entries (ITN-14)', () => {
  const ItineraryModel = model<Itinerary>('ItinerarySchemaTest', ItinerarySchema);

  const validateEntries = (count: number, description: string, amountMinor: number) =>
    new ItineraryModel({
      ownerUserId: new Types.ObjectId(),
      title: 'Cairo trip',
      countryIds: ['EG'],
      startDate: '2027-03-30',
      days: [
        {
          cityId: 'cairo',
          budgetEntries: Array.from({ length: count }, () => ({
            category: BudgetCategory.FOOD,
            description,
            amountMinor,
            currency: 'EGP',
          })),
        },
      ],
    }).validate();

  it('accepts the exact limits, including a description with supplementary characters', async () => {
    await expect(
      validateEntries(
        MAX_BUDGET_ENTRIES_PER_DAY,
        '🍜'.repeat(MAX_BUDGET_ENTRY_DESCRIPTION_LENGTH),
        MAX_AMOUNT_MINOR,
      ),
    ).resolves.toBeUndefined();
  });

  it('rejects too many entries on a day', async () => {
    await expect(
      validateEntries(MAX_BUDGET_ENTRIES_PER_DAY + 1, 'Lunch', 100),
    ).rejects.toHaveProperty(['errors', 'days.0.budgetEntries']);
  });

  it('rejects a description beyond the length limit', async () => {
    const description = '🍜'.repeat(MAX_BUDGET_ENTRY_DESCRIPTION_LENGTH + 1);
    await expect(validateEntries(1, description, 100)).rejects.toHaveProperty([
      'errors',
      'days.0.budgetEntries.0.description',
    ]);
  });

  it('rejects an amount above the upper limit', async () => {
    await expect(validateEntries(1, 'Lunch', MAX_AMOUNT_MINOR + 1)).rejects.toHaveProperty([
      'errors',
      'days.0.budgetEntries.0.amountMinor',
    ]);
  });
});
