// ITN-18: currency conversion of amounts kept in minor units. Pure, so it is unit tested alone.

// A currency's number of decimals (EGP 2, JPY 0, KWD 3), from Intl, as the PDF (ITN-28) formats
// money. An unknown code falls back to 2.
export const currencyDecimals = (currency: string): number => {
  try {
    return (
      new Intl.NumberFormat('en', {
        style: 'currency',
        currency,
      }).resolvedOptions().maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
};

// How many units of `to` one unit of `from` buys, through the common base of `rates` (each rate
// is units per one unit of the base). Null when either currency has no rate.
export const crossRate = (
  from: string,
  to: string,
  rates: Readonly<Record<string, number>>,
): number | null => {
  if (from === to) return 1;
  const fromRate = rates[from];
  const toRate = rates[to];
  if (!fromRate || !toRate) return null;
  return toRate / fromRate;
};

// Rounds half away from zero (amounts are never negative, so: half up). The value is first
// snapped to 6 decimals, so binary float noise (1234.4999999998 for an exact 1234.5) cannot flip
// the rounding.
const roundHalfUp = (value: number): number => {
  const snapped = Number(value.toFixed(6));
  return Math.sign(snapped) * Math.round(Math.abs(snapped));
};

/**
 * An amount in minor units of `from`, in minor units of `to`: to major units with `from`'s
 * decimals, times the cross rate, back to minor units with `to`'s decimals, rounded once. The
 * same currency is returned unchanged. Null when a rate is missing.
 */
export const convertMinor = (
  amountMinor: number,
  from: string,
  to: string,
  rates: Readonly<Record<string, number>>,
): number | null => {
  if (from === to) return amountMinor;
  const rate = crossRate(from, to, rates);
  if (rate === null) return null;
  const major = amountMinor / 10 ** currencyDecimals(from);
  return roundHalfUp(major * rate * 10 ** currencyDecimals(to));
};
