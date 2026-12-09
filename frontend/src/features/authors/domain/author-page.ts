/* C-10 · Author page (BLG-12). GET /api/authors/:id pages its stories and public itineraries with one
   shared `page`, so the URL keeps a page per list and the server asks for each list's page. */

export type AuthorQuery = { stories: number; trips: number };
type RawParams = Record<string, string | string[] | undefined>;

export const AUTHOR_PAGE_SIZE = 10;
/** Countries named in the header before it says "and more". */
export const FOOTPRINT_MAX = 4;

/** A page number from the URL: whole numbers from 1; anything else is page 1. */
function pageOf(value: string | string[] | undefined): number {
  const n = Number(Array.isArray(value) ? value[0] : value);
  return Number.isSafeInteger(n) && n > 1 ? n : 1;
}

export function readAuthorQuery(params: RawParams): AuthorQuery {
  return { stories: pageOf(params.stories), trips: pageOf(params.trips) };
}

/** The page's URL, leaving out first pages so the plain /authors/:id stays canonical. */
export function authorHref(id: string, { stories, trips }: AuthorQuery): string {
  const params = new URLSearchParams();
  if (trips > 1) params.set("trips", String(trips));
  if (stories > 1) params.set("stories", String(stories));
  const qs = params.toString();
  return `/authors/${encodeURIComponent(id)}${qs ? `?${qs}` : ""}`;
}

export const lastPage = (total: number) => Math.max(1, Math.ceil(total / AUTHOR_PAGE_SIZE));

/** "Stories 11–20 of 23", for the announcement after a page change. */
export function rangeLabel(what: string, page: number, total: number): string {
  const from = Math.min((page - 1) * AUTHOR_PAGE_SIZE + 1, total);
  const to = Math.min(page * AUTHOR_PAGE_SIZE, total);
  return `${what} ${from}–${to} of ${total}`;
}

/**
 * Where the author has planned trips: country codes in the order their newest trips list them, each once.
 * `more` is true when there are countries or trips we haven't seen (the API gives one page of trips).
 */
export function footprint(trips: { countryIds: string[] }[], totalTrips: number): { codes: string[]; more: boolean } {
  const seen = [...new Set(trips.flatMap((t) => t.countryIds))];
  return { codes: seen.slice(0, FOOTPRINT_MAX), more: seen.length > FOOTPRINT_MAX || totalTrips > trips.length };
}
