// C-02 · Pure logic for flight search: the URL state, the API shapes, and the checks the form makes (FLT-11, FLT-12, FLT-15, GEN-05, GEN-06).

export type CabinClass = "ECONOMY" | "PREMIUM_ECONOMY" | "BUSINESS" | "FIRST";
export type SortBy = "" | "PRICE" | "DURATION" | "DEPARTURE_TIME";

/** Everything the page shows is a function of this, and it lives in the URL. */
export type Search = {
  from: string; // IATA code, "" when not chosen
  to: string;
  depart: string; // YYYY-MM-DD
  ret: string; // YYYY-MM-DD, "" for one-way
  adults: number;
  children: number;
  infants: number;
  cabin: CabinClass | "";
  min: string; // whole currency units as typed, "" when unset
  max: string;
  sort: SortBy;
  page: number; // the outbound list's page (the only list one way)
  rpage: number; // the return list's page, paged on its own
};

export const PAGE_SIZE = 10;
export const MAX_PASSENGERS = 9;
export const CABINS: { value: CabinClass | ""; label: string }[] = [
  { value: "", label: "Any cabin" },
  { value: "ECONOMY", label: "Economy" },
  { value: "PREMIUM_ECONOMY", label: "Premium economy" },
  { value: "BUSINESS", label: "Business" },
  { value: "FIRST", label: "First" },
];
export const CABIN_LABEL: Record<CabinClass, string> = { ECONOMY: "Economy", PREMIUM_ECONOMY: "Premium economy", BUSINESS: "Business", FIRST: "First" };
export const SORTS: { value: SortBy; label: string }[] = [
  { value: "", label: "Best match" },
  { value: "PRICE", label: "Lowest price" },
  { value: "DURATION", label: "Shortest" },
  { value: "DEPARTURE_TIME", label: "Earliest departure" },
];

type Query = Record<string, string | string[] | undefined>;
const text = (q: Query, key: string) => (typeof q[key] === "string" ? (q[key] as string) : "");
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const IATA = /^[A-Za-z]{3}$/;

export function parseSearch(q: Query): Search {
  const count = (key: string, fallback: number) => (/^\d$/.test(text(q, key)) ? Number(text(q, key)) : fallback);
  const money = (key: string) => (/^\d{1,7}$/.test(text(q, key)) ? text(q, key) : "");
  const cabin = text(q, "cabin");
  const sort = text(q, "sort");
  const page = text(q, "page");
  return {
    from: IATA.test(text(q, "from")) ? text(q, "from").toUpperCase() : "",
    to: IATA.test(text(q, "to")) ? text(q, "to").toUpperCase() : "",
    depart: DATE.test(text(q, "depart")) ? text(q, "depart") : "",
    ret: DATE.test(text(q, "return")) ? text(q, "return") : "",
    adults: Math.max(1, count("adults", 1)),
    children: count("children", 0),
    infants: count("infants", 0),
    cabin: CABINS.some((c) => c.value === cabin) ? (cabin as CabinClass | "") : "",
    min: money("min"),
    max: money("max"),
    sort: SORTS.some((s) => s.value === sort) ? (sort as SortBy) : "",
    page: /^[1-9]\d{0,3}$/.test(page) ? Number(page) : 1,
    rpage: /^[1-9]\d{0,3}$/.test(text(q, "rpage")) ? Number(text(q, "rpage")) : 1,
  };
}

export function searchHref(s: Search): string {
  const query = new URLSearchParams();
  const set = (k: string, v: string | number, skip: boolean) => { if (!skip) query.set(k, String(v)); };
  set("from", s.from, !s.from);
  set("to", s.to, !s.to);
  set("depart", s.depart, !s.depart);
  set("return", s.ret, !s.ret);
  set("adults", s.adults, s.adults === 1);
  set("children", s.children, s.children === 0);
  set("infants", s.infants, s.infants === 0);
  set("cabin", s.cabin, !s.cabin);
  set("min", s.min, !s.min);
  set("max", s.max, !s.max);
  set("sort", s.sort, !s.sort);
  set("page", s.page, s.page === 1);
  set("rpage", s.rpage, s.rpage === 1 || !s.ret);
  const qs = query.toString();
  return qs ? `/flights?${qs}` : "/flights";
}

/** Whether the URL holds a search that can be run (the form was filled and submitted). */
export const isRunnable = (s: Search) => Boolean(s.from && s.to && s.depart) && s.from !== s.to;

export type FormErrors = Partial<Record<"from" | "to" | "depart" | "ret" | "adults" | "infants" | "price", string>>;

/** What stops a search from running, in the words the field shows (GEN-02). */
export function validate(s: Search): FormErrors {
  const errors: FormErrors = {};
  if (!s.from) errors.from = "Choose where you're flying from.";
  if (!s.to) errors.to = "Choose where you're flying to.";
  else if (s.to === s.from) errors.to = "Choose a different airport to fly to.";
  if (!s.depart) errors.depart = "Choose a departure date.";
  if (s.ret && s.depart && s.ret < s.depart) errors.ret = "Return on or after the departure date.";
  if (s.infants > s.adults) errors.infants = "Each infant needs an adult. Add an adult or remove an infant.";
  else if (s.adults + s.children + s.infants > MAX_PASSENGERS) errors.adults = `Book up to ${MAX_PASSENGERS} passengers at a time.`;
  if (s.min && s.max && Number(s.min) > Number(s.max)) errors.price = "The lowest price can't be above the highest.";
  return errors;
}

/**
 * The API's one-way query (money in minor units). A round trip asks twice, the return as the route reversed on
 * the return date: the same list the API's own round trip gives (SCHEMA FLT-12(a)), but with its own page.
 * shortcut: `× 100` assumes a 2-decimal currency, as every fare today is; use the currency's minor unit if that changes.
 */
export function apiQuery(s: Search, leg: "out" | "back" = "out") {
  const back = leg === "back";
  return {
    originAirportId: back ? s.to : s.from,
    destinationAirportId: back ? s.from : s.to,
    departureDate: back ? s.ret : s.depart,
    adults: s.adults,
    children: s.children,
    infants: s.infants,
    cabinClass: s.cabin || undefined,
    minPriceMinor: s.min ? Number(s.min) * 100 : undefined,
    maxPriceMinor: s.max ? Number(s.max) * 100 : undefined,
    sortBy: s.sort || undefined,
    page: back ? s.rpage : s.page,
    limit: PAGE_SIZE,
  };
}

export type Cabin = {
  id: string;
  cabinClass: CabinClass;
  seatsAvailable: number;
  priceMinor: number;
  fares: { adultMinor: number; childMinor: number; infantMinor: number };
  currency: string;
  freeBagCount: number;
  maxWeightKgPerBag: number;
};

/** One item of GET /api/flights/search. */
export type Result = {
  id: string;
  flightNumber: string;
  originAirportId: string;
  destinationAirportId: string;
  departureLocal: string;
  arrivalLocal: string;
  departureUtc: string;
  arrivalUtc: string;
  airline: { id: string; name: string };
  cabins: Cabin[];
};
export type Paged = { items: Result[]; page: number; limit: number; total: number };
export type Response = Paged | { outbound: Paged; return: Paged };

/** "12" in a count field while typing is fine; only a whole number in range is kept. */
export const countValue = (raw: string, min: number, max: number): number | null =>
  /^\d{1,2}$/.test(raw) && Number(raw) >= min && Number(raw) <= max ? Number(raw) : null;
export const isRoundTrip = (r: Response): r is { outbound: Paged; return: Paged } => "outbound" in r;

/** Days between two local wall-clock dates (date parts only), for RouteLine's "+1". */
export const daysLater = (fromLocal: string, toLocal: string) => Math.round((Date.parse(toLocal.slice(0, 10)) - Date.parse(fromLocal.slice(0, 10))) / 864e5);

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What this cabin costs everyone, before bags (infants pay their own fare and take no seat). */
export const cabinTotal = (c: Cabin, s: Pick<Search, "adults" | "children" | "infants">) =>
  c.fares.adultMinor * s.adults + c.fares.childMinor * s.children + c.fares.infantMinor * s.infants;

export const travelersLabel = (s: Pick<Search, "adults" | "children" | "infants">) =>
  [plural(s.adults, "adult"), s.children ? plural(s.children, "child", "children") : "", s.infants ? plural(s.infants, "infant") : ""].filter(Boolean).join(", ");
