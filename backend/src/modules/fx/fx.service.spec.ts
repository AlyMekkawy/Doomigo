import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';

import { FX_RATES_CLIENT } from './fx-rates.client';
import { FxService } from './fx.service';
import { ExchangeRate } from './schemas/exchange-rate.schema';

const HOUR = 3_600_000;
const NOW = new Date('2026-11-18T12:00:00.000Z');

const stored = (hoursAgo: number) => ({
  _id: 'USD',
  rates: { USD: 1, EGP: 50 },
  rateDate: '2026-11-18',
  fetchedAt: new Date(NOW.getTime() - hoursAgo * HOUR),
});

const fetched = {
  base: 'USD',
  rates: { USD: 1, EGP: 51 },
  providerUpdatedAt: new Date('2026-11-18T00:02:31.000Z'),
};

describe('FxService (ITN-18)', () => {
  let service: FxService;
  let cache: ReturnType<typeof stored> | null;
  const model = { findById: jest.fn(), updateOne: jest.fn() };
  const client = { fetchLatest: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    cache = null;
    model.findById.mockImplementation(() => ({
      lean: () => ({ exec: () => Promise.resolve(cache) }),
    }));
    model.updateOne.mockImplementation(
      (
        _filter: unknown,
        update: { $set: Omit<ReturnType<typeof stored>, '_id'> },
      ) => ({
        exec: () => {
          cache = { _id: 'USD', ...update.$set };
          return Promise.resolve({ matchedCount: 1 });
        },
      }),
    );
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FxService,
        { provide: getModelToken(ExchangeRate.name), useValue: model },
        { provide: FX_RATES_CLIENT, useValue: client },
      ],
    }).compile();
    service = module.get(FxService);
  });

  it('uses fresh cached rates without calling the API', async () => {
    cache = stored(2);

    const rates = await service.getRates(NOW);

    expect(client.fetchLatest).not.toHaveBeenCalled();
    expect(rates).toEqual({
      base: 'USD',
      rates: { USD: 1, EGP: 50 },
      rateDate: '2026-11-18',
      fetchedAt: cache.fetchedAt,
      stale: false,
    });
  });

  it('fetches and caches the rates when there are none yet, dated by the provider (UTC)', async () => {
    client.fetchLatest.mockResolvedValue(fetched);

    const rates = await service.getRates(NOW);

    expect(client.fetchLatest).toHaveBeenCalledWith('USD');
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: 'USD' },
      {
        $set: {
          rates: { USD: 1, EGP: 51 },
          rateDate: '2026-11-18',
          providerUpdatedAt: fetched.providerUpdatedAt,
          fetchedAt: NOW,
        },
      },
      { upsert: true },
    );
    expect(rates).toMatchObject({ rates: { EGP: 51 }, stale: false });
  });

  it('returns null when there are no rates and the API is down, and stores nothing', async () => {
    client.fetchLatest.mockRejectedValue(new Error('down'));

    await expect(service.getRates(NOW)).resolves.toBeNull();
    expect(model.updateOne).not.toHaveBeenCalled();
  });

  it('keeps the last cached rates when a refresh of old rates fails, retrying at most hourly', async () => {
    cache = stored(30);
    client.fetchLatest.mockRejectedValue(new Error('down'));

    const first = await service.getRates(NOW);
    const soon = await service.getRates(new Date(NOW.getTime() + HOUR / 2));
    await service.getRates(new Date(NOW.getTime() + HOUR));

    expect(first).toMatchObject({ rates: { EGP: 50 }, stale: false });
    expect(soon).toMatchObject({ rates: { EGP: 50 } });
    expect(model.updateOne).not.toHaveBeenCalled();
    // Once now, not again within the hour, then once more an hour later.
    expect(client.fetchLatest).toHaveBeenCalledTimes(2);
  });

  it('flags rates older than 36 hours as stale, still using them', async () => {
    cache = stored(40);
    client.fetchLatest.mockRejectedValue(new Error('down'));

    await expect(service.getRates(NOW)).resolves.toMatchObject({
      rates: { EGP: 50 },
      stale: true,
    });
  });

  it('replaces day-old rates on the next request', async () => {
    cache = stored(25);
    client.fetchLatest.mockResolvedValue(fetched);

    await expect(service.getRates(NOW)).resolves.toMatchObject({
      rates: { EGP: 51 },
      stale: false,
    });
  });

  it('shares one fetch between concurrent requests', async () => {
    let release!: () => void;
    client.fetchLatest.mockReturnValue(
      new Promise((resolve) => {
        release = () => resolve(fetched);
      }),
    );

    const all = Promise.all([
      service.getRates(NOW),
      service.getRates(NOW),
      service.getRates(NOW),
    ]);
    await new Promise((resolve) => setImmediate(resolve));
    release();
    const results = await all;

    expect(client.fetchLatest).toHaveBeenCalledTimes(1);
    for (const rates of results) {
      expect(rates).toMatchObject({ rates: { EGP: 51 } });
    }
  });

  it('refreshes on the daily schedule, and a failure is not thrown', async () => {
    client.fetchLatest.mockRejectedValueOnce(new Error('down'));
    await expect(service.refreshDaily()).resolves.toBeUndefined();

    client.fetchLatest.mockResolvedValueOnce(fetched);
    await service.refreshDaily();
    expect(cache).toMatchObject({ rates: { EGP: 51 } });
  });
});
