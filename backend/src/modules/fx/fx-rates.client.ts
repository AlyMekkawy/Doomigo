import { ConfigService } from '@nestjs/config';

// ITN-18: the public exchange-rate API behind a token, so tests replace it (as STRIPE_CLIENT).
export const FX_RATES_CLIENT = Symbol('FX_RATES_CLIENT');

// open.er-api.com (ExchangeRate-API's open access): free, no key, updated once a day, and covers
// every supported currency (GEN-12). FX_RATES_URL can point elsewhere with the same format.
export const DEFAULT_FX_RATES_URL = 'https://open.er-api.com/v6/latest';
const FX_REQUEST_TIMEOUT_MS = 10_000;

export interface FetchedRates {
  base: string;
  rates: Record<string, number>;
  providerUpdatedAt: Date;
}

export interface FxRatesClient {
  fetchLatest(base: string): Promise<FetchedRates>;
}

interface OpenErApiResponse {
  result?: string;
  base_code?: string;
  time_last_update_unix?: number;
  rates?: Record<string, unknown>;
}

// GET {url}/{base} → { result: 'success', base_code, time_last_update_unix, rates: { CODE: n } }.
// Anything else (an error result, a missing or non-positive rate, a timeout) throws; the caller
// keeps the last cached rates.
export class HttpFxRatesClient implements FxRatesClient {
  constructor(private readonly baseUrl: string) {}

  async fetchLatest(base: string): Promise<FetchedRates> {
    const response = await fetch(
      `${this.baseUrl.replace(/\/+$/, '')}/${encodeURIComponent(base)}`,
      { signal: AbortSignal.timeout(FX_REQUEST_TIMEOUT_MS) },
    );
    if (!response.ok) {
      throw new Error(`Exchange-rate API answered ${response.status}`);
    }
    const body = (await response.json()) as OpenErApiResponse;
    if (
      body.result !== 'success' ||
      body.base_code !== base ||
      typeof body.time_last_update_unix !== 'number' ||
      !body.rates
    ) {
      throw new Error('Exchange-rate API returned an unexpected answer');
    }
    const rates: Record<string, number> = {};
    for (const [code, value] of Object.entries(body.rates)) {
      if (
        /^[A-Z]{3}$/.test(code) &&
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value > 0
      ) {
        rates[code] = value;
      }
    }
    rates[base] = 1;
    return {
      base,
      rates,
      providerUpdatedAt: new Date(body.time_last_update_unix * 1000),
    };
  }
}

export const fxRatesClientProvider = {
  provide: FX_RATES_CLIENT,
  inject: [ConfigService],
  useFactory: (config: ConfigService): FxRatesClient =>
    new HttpFxRatesClient(
      config.get<string>('FX_RATES_URL') || DEFAULT_FX_RATES_URL,
    ),
};
