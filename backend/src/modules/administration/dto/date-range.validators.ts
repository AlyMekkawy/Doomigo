import { ValidateBy } from 'class-validator';

import { isCalendarDate } from '../../../common/schemas/schema.validators';

// Shared `from` / `to` day validators for admin list queries (ACC-17, GEN-07).
export const IsCalendarDate = () =>
  ValidateBy({
    name: 'isCalendarDate',
    validator: {
      validate: (value: unknown) =>
        typeof value === 'string' && isCalendarDate(value),
      defaultMessage: (args) =>
        `${args?.property ?? 'value'} must be a real date in YYYY-MM-DD format`,
    },
  });

// Applied to `to`: only checked once both bounds are valid dates.
export const IsNotBeforeFrom = () =>
  ValidateBy({
    name: 'isNotBeforeFrom',
    validator: {
      validate: (value: unknown, args) => {
        const from = (args?.object as { from?: unknown } | undefined)?.from;
        if (typeof value !== 'string' || typeof from !== 'string') return true;
        if (!isCalendarDate(value) || !isCalendarDate(from)) return true;
        return value >= from;
      },
      defaultMessage: () => 'to must be on or after from',
    },
  });
