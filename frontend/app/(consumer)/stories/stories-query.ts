// C-08 · The stories search query. Pure, and not in the "use client" StoriesSearch module: the server
// page calls it, and functions imported from a client module reach the server only as references.

/** GEN-05: the list shows 10 per page. */
export const PAGE_SIZE = 10;

export type Filters = { q: string; tag: string; page: number };

export function readFilters(params: Record<string, string | string[] | undefined>): Filters {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const page = Number.parseInt(one(params.page), 10);
  return {
    q: one(params.q).trim(),
    tag: one(params.tag).trim().toLowerCase(),
    page: Number.isFinite(page) && page > 1 ? page : 1,
  };
}
