import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import { Model } from 'mongoose';

import {
  FX_BASE_CURRENCY,
  FX_FETCH_CRON,
  FX_REFRESH_AFTER_HOURS,
  FX_RETRY_MINUTES,
  FX_STALE_AFTER_HOURS,
} from '../../config/business.constants';
import { FX_RATES_CLIENT } from './fx-rates.client';
import type { FxRatesClient } from './fx-rates.client';
import { ExchangeRate } from './schemas/exchange-rate.schema';

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;

// ITN-18: the rates a conversion uses, with the date shown to the user.
export interface FxRates {
  base: string;
  // Units of each currency per one unit of the base.
  rates: Readonly<Record<string, number>>;
  rateDate: string; // YYYY-MM-DD
  fetchedAt: Date;
  // The daily fetch has been failing: these are the last cached rates.
  stale: boolean;
}

interface StoredRates {
  _id: string;
  rates: Record<string, number>;
  rateDate: string;
  fetchedAt: Date;
}

/**
 * ITN-18: "exchange rates fetched once per day from a configured public exchange-rate API and
 * cached in the database ... If the API is unavailable, the last cached rates are used."
 * - The daily cron (FX_FETCH_CRON) refreshes them; it only runs where ScheduleModule does
 *   (not in tests).
 * - A request finding no rates, or rates older than FX_REFRESH_AFTER_HOURS (a daily run was
 *   missed), tries one fetch, at most once per FX_RETRY_MINUTES while the API keeps failing;
 *   concurrent requests share the same fetch.
 * - A failed fetch never touches the cache.
 */
@Injectable()
export class FxService {
  private readonly logger = new Logger(FxService.name);
  private inFlight: Promise<boolean> | null = null;
  // When the last fetch failed (null after a success), so a down API is not retried on every
  // request.
  private lastFailureAt: Date | null = null;

  constructor(
    @InjectModel(ExchangeRate.name)
    private readonly exchangeRateModel: Model<ExchangeRate>,
    @Inject(FX_RATES_CLIENT) private readonly client: FxRatesClient,
  ) {}

  @Cron(FX_FETCH_CRON)
  async refreshDaily(): Promise<void> {
    await this.refresh();
  }

  // Fetches the latest rates and stores them. Returns whether it succeeded; a failure is logged
  // and leaves the cached rates in place. Concurrent calls share one fetch.
  refresh(now = new Date()): Promise<boolean> {
    if (!this.inFlight) {
      this.inFlight = this.fetchAndStore(now)
        .then((succeeded) => {
          this.lastFailureAt = succeeded ? null : now;
          return succeeded;
        })
        .finally(() => {
          this.inFlight = null;
        });
    }
    return this.inFlight;
  }

  /**
   * The rates to convert with, or null when there are none at all (never fetched, and the API
   * is unavailable): the caller then answers 503 FX_UNAVAILABLE.
   */
  async getRates(now = new Date()): Promise<FxRates | null> {
    let stored = await this.findStored();
    if (this.shouldRefresh(stored, now)) {
      if (await this.refresh(now)) stored = await this.findStored();
    }
    if (!stored) return null;
    return {
      base: stored._id,
      rates: stored.rates,
      rateDate: stored.rateDate,
      fetchedAt: stored.fetchedAt,
      stale:
        now.getTime() - stored.fetchedAt.getTime() >
        FX_STALE_AFTER_HOURS * MS_PER_HOUR,
    };
  }

  private shouldRefresh(stored: StoredRates | null, now: Date): boolean {
    const old =
      !stored ||
      now.getTime() - stored.fetchedAt.getTime() >=
        FX_REFRESH_AFTER_HOURS * MS_PER_HOUR;
    const retryAllowed =
      !this.lastFailureAt ||
      now.getTime() - this.lastFailureAt.getTime() >=
        FX_RETRY_MINUTES * MS_PER_MINUTE;
    return old && (retryAllowed || this.inFlight !== null);
  }

  private findStored(): Promise<StoredRates | null> {
    return this.exchangeRateModel
      .findById(FX_BASE_CURRENCY)
      .lean<StoredRates>()
      .exec();
  }

  private async fetchAndStore(now: Date): Promise<boolean> {
    try {
      const fetched = await this.client.fetchLatest(FX_BASE_CURRENCY);
      await this.exchangeRateModel
        .updateOne(
          { _id: FX_BASE_CURRENCY },
          {
            $set: {
              rates: fetched.rates,
              rateDate: fetched.providerUpdatedAt.toISOString().slice(0, 10),
              providerUpdatedAt: fetched.providerUpdatedAt,
              fetchedAt: now,
            },
          },
          { upsert: true },
        )
        .exec();
      return true;
    } catch (error) {
      this.logger.warn(
        `Exchange rates could not be refreshed; the cached ones stay in use: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return false;
    }
  }
}
