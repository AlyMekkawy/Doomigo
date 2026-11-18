import { HttpFxRatesClient } from './fx-rates.client';

const respond = (body: unknown, ok = true, status = 200) =>
  jest.spyOn(global, 'fetch').mockResolvedValue({
    ok,
    status,
    json: () => Promise.resolve(body),
  } as Response);

describe('HttpFxRatesClient (ITN-18)', () => {
  const client = new HttpFxRatesClient('https://rates.example/v6/latest/');

  afterEach(() => jest.restoreAllMocks());

  it('reads the open.er-api.com format: rates and the provider update time', async () => {
    const fetchSpy = respond({
      result: 'success',
      base_code: 'USD',
      time_last_update_unix: 1_763_337_600, // 2025-11-17T00:00:00Z
      rates: { USD: 1, EGP: 47.5, JPY: 154.2 },
    });

    const rates = await client.fetchLatest('USD');

    expect(fetchSpy.mock.calls[0][0]).toBe(
      'https://rates.example/v6/latest/USD',
    );
    expect(rates).toEqual({
      base: 'USD',
      rates: { USD: 1, EGP: 47.5, JPY: 154.2 },
      providerUpdatedAt: new Date('2025-11-17T00:00:00.000Z'),
    });
  });

  it('drops malformed rates and always rates the base at 1', async () => {
    respond({
      result: 'success',
      base_code: 'USD',
      time_last_update_unix: 1_763_337_600,
      rates: { EGP: 47.5, BAD: 'x', ZERO: 0, NEG: -1, lower: 2, EUR: null },
    });

    expect((await client.fetchLatest('USD')).rates).toEqual({
      EGP: 47.5,
      USD: 1,
    });
  });

  it.each([
    [{ result: 'error', 'error-type': 'unsupported-code' }],
    [
      {
        result: 'success',
        base_code: 'EUR',
        time_last_update_unix: 1,
        rates: {},
      },
    ],
    [{ result: 'success', base_code: 'USD', rates: { EGP: 1 } }],
    [{ result: 'success', base_code: 'USD', time_last_update_unix: 1 }],
  ])('rejects an unexpected answer %j', async (body) => {
    respond(body);
    await expect(client.fetchLatest('USD')).rejects.toThrow();
  });

  it('rejects an HTTP error', async () => {
    respond({}, false, 503);
    await expect(client.fetchLatest('USD')).rejects.toThrow('503');
  });
});
