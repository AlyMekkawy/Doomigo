import { convertMinor, crossRate, currencyDecimals } from './fx-conversion';

// Units per 1 USD.
const RATES = { USD: 1, EGP: 50, EUR: 0.9, JPY: 150 };

describe('fx-conversion (ITN-18)', () => {
  it("reads each currency's decimals from Intl (EGP 2, JPY 0, KWD 3)", () => {
    expect(currencyDecimals('EGP')).toBe(2);
    expect(currencyDecimals('USD')).toBe(2);
    expect(currencyDecimals('JPY')).toBe(0);
    expect(currencyDecimals('KWD')).toBe(3);
  });

  it('cross-converts through the base', () => {
    expect(crossRate('USD', 'EGP', RATES)).toBe(50);
    expect(crossRate('EGP', 'USD', RATES)).toBe(1 / 50);
    expect(crossRate('EUR', 'EGP', RATES)).toBeCloseTo(50 / 0.9);
    expect(crossRate('EGP', 'EGP', {})).toBe(1);
    expect(crossRate('USD', 'GBP', RATES)).toBeNull();
  });

  it.each([
    // $10.00 -> 500.00 EGP
    [1000, 'USD', 'EGP', 50000],
    // 50.00 EGP -> $1.00
    [5000, 'EGP', 'USD', 100],
    // ¥1500 (no decimals) -> $10.00
    [1500, 'JPY', 'USD', 1000],
    // $10.00 -> ¥1500
    [1000, 'USD', 'JPY', 1500],
    // €9.00 -> 500.00 EGP, through USD
    [900, 'EUR', 'EGP', 50000],
    // the same currency is unchanged
    [12345, 'EGP', 'EGP', 12345],
    [0, 'USD', 'EGP', 0],
  ])('converts %d %s to %s minor units: %d', (amount, from, to, expected) => {
    expect(convertMinor(amount, from, to, RATES)).toBe(expected);
  });

  it('rounds half up to the target minor unit, once', () => {
    const halves = { USD: 1, EUR: 0.5 };
    expect(convertMinor(1, 'USD', 'EUR', halves)).toBe(1); // 0.5 -> 1
    expect(convertMinor(3, 'USD', 'EUR', halves)).toBe(2); // 1.5 -> 2
    expect(convertMinor(2, 'USD', 'EUR', { USD: 1, EUR: 0.2 })).toBe(0); // 0.4 -> 0
  });

  it('is not thrown off by binary float noise at a half', () => {
    // 1.005 * 100 is 100.49999999999999 in binary floating point.
    expect(convertMinor(1005, 'JPY', 'USD', { USD: 1, JPY: 1000 })).toBe(101);
  });

  it('returns null when a rate is missing', () => {
    expect(convertMinor(100, 'USD', 'GBP', RATES)).toBeNull();
    expect(convertMinor(100, 'GBP', 'USD', RATES)).toBeNull();
  });
});
