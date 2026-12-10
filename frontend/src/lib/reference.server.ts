import { publicApi } from "./api.server";

/**
 * Seeded reference data (GEN-12), the same for every visitor, so it is cached for a day and shared
 * by pages that otherwise render per request (docs/RENDERING.md). Server only.
 */
const DAY = 86_400;
/** The largest page GET /api/cities returns (GEN-05). */
const CITY_PAGE_LIMIT = 100;

export type Country = { code: string; name: string };

/** GET /api/countries, or null if it couldn't be loaded (pages fall back to the browser's names). */
export async function getCountries(): Promise<Country[] | null> {
  try {
    return await publicApi<Country[]>("/countries", {}, { revalidate: DAY });
  } catch {
    return null;
  }
}

/** City id → name for every city in the given countries. /cities is paged, so each country is read page by page. */
export async function getCityNames(countryCodes: string[]): Promise<Record<string, string>> {
  const names: Record<string, string> = {};
  await Promise.all(
    countryCodes.map(async (countryCode) => {
      for (let page = 1; ; page++) {
        const res = await publicApi<{ items: { id: string; name: string }[]; total: number }>(
          "/cities",
          { query: { countryCode, page, limit: CITY_PAGE_LIMIT } },
          { revalidate: DAY },
        );
        for (const c of res.items) names[c.id] = c.name;
        if (page * CITY_PAGE_LIMIT >= res.total || res.items.length === 0) break;
      }
    }),
  );
  return names;
}
