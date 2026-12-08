import type {
  AirlineDraft,
  AirlineField,
  FieldErrors,
  HotelDraft,
  HotelField,
  ProviderType,
} from "./provider.types.ts";

/** Mirrors CreateAirlineDto, CreateHotelDto and MAX_IMAGES_PER_ENTITY in the backend. */
export const AIRLINE_NAME_MAX = 100;
export const AIRLINE_DESCRIPTION_MAX = 1000;
export const HOTEL_PHOTOS_MAX = 5;
export const AIRLINE_LOGO_MAX = 1;
export const DEFAULT_CHECK_IN = "14:00";
export const DEFAULT_CHECK_OUT = "12:00";

const AIRLINE_CODE = /^[A-Za-z0-9]{2}$/;
const LOCAL_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export const PROVIDER_LABELS: Record<ProviderType, string> = { hotel: "Hotel", airline: "Airline" };

export function normalizeProviderType(raw: string | string[] | undefined): ProviderType {
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim().toLowerCase();
  return value === "airline" ? "airline" : "hotel";
}

export function emptyHotelDraft(): HotelDraft {
  return {
    name: "",
    address: "",
    city: null,
    checkInTime: DEFAULT_CHECK_IN,
    checkOutTime: DEFAULT_CHECK_OUT,
    starRating: "",
    description: "",
    amenities: [],
    amenityText: "",
    askZone: false,
    timeZone: "",
    photos: [],
  };
}

export function emptyAirlineDraft(): AirlineDraft {
  return { name: "", code: "", description: "", logo: [] };
}

// shortcut: copied from M-14's profile-form.ts (develop) so create and edit treat amenities alike;
// move both into one shared module once develop is merged into this branch.
/** As the backend stores them: trimmed, lowercased, blanks dropped, each once. */
export function normalizeAmenity(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

export function addAmenity(list: string[], text: string): string[] {
  const amenity = normalizeAmenity(text);
  return amenity && !list.includes(amenity) ? [...list, amenity] : list;
}

/** Common amenities offered as one-click suggestions; any other text can be typed. */
export const SUGGESTED_AMENITIES = ["wifi", "pool", "breakfast", "parking", "gym", "spa", "restaurant", "air conditioning", "airport shuttle", "pet friendly"];

/** "air conditioning" → "Air conditioning", for display only. */
export const amenityLabel = (amenity: string) => amenity.charAt(0).toUpperCase() + amenity.slice(1);

/** "Africa/Cairo" → "Africa/Cairo" with spaces for underscores, as M-14 shows zones. */
export const zoneLabel = (zone: string) => zone.replace(/_/g, " ");

// Wording shared with M-14's edit page (profile-form.ts, HotelProfile.tsx), so create and edit agree.
const NAME_REQUIRED = "Enter the name travelers see.";
const CITY_REQUIRED = "Choose the city the hotel is in.";
const STARS_INVALID = "Choose from 1 to 5 stars.";
const CODE_REQUIRED = "Enter the 2-character airline code, like MS.";
const CODE_INVALID = "Use exactly 2 letters or digits, like MS or 9W.";
const checkCode = (code: string) => (!code.trim() ? CODE_REQUIRED : AIRLINE_CODE.test(code.trim()) ? undefined : CODE_INVALID);

export const HOTEL_RULES: Record<HotelField, (d: HotelDraft) => string | undefined> = {
  name: (d) => (d.name.trim() ? undefined : NAME_REQUIRED),
  address: (d) => (d.address.trim() ? undefined : "Enter the street address."),
  city: (d) => (d.city ? undefined : CITY_REQUIRED),
  checkInTime: (d) => (LOCAL_TIME.test(d.checkInTime) ? undefined : "Enter a check-in time, like 14:00."),
  checkOutTime: (d) => (LOCAL_TIME.test(d.checkOutTime) ? undefined : "Enter a check-out time, like 12:00."),
  starRating: (d) =>
    d.starRating === "" || /^[1-5]$/.test(d.starRating) ? undefined : STARS_INVALID,
  description: () => undefined,
  amenities: () => undefined,
  timeZone: (d) => (d.askZone && !d.timeZone ? "Choose the hotel's time zone." : undefined),
  photos: (d) => (d.photos.length <= HOTEL_PHOTOS_MAX ? undefined : `Add at most ${HOTEL_PHOTOS_MAX} photos.`),
};

export const AIRLINE_RULES: Record<AirlineField, (d: AirlineDraft) => string | undefined> = {
  name: (d) => {
    const name = d.name.trim();
    if (!name) return NAME_REQUIRED;
    return name.length > AIRLINE_NAME_MAX ? `Keep the name to ${AIRLINE_NAME_MAX} characters or fewer.` : undefined;
  },
  code: (d) => checkCode(d.code),
  description: (d) =>
    d.description.trim().length > AIRLINE_DESCRIPTION_MAX
      ? `Keep the description to ${AIRLINE_DESCRIPTION_MAX.toLocaleString("en")} characters or fewer.`
      : undefined,
  logo: (d) => (d.logo.length <= AIRLINE_LOGO_MAX ? undefined : "Add one logo only."),
};

function validate<D, F extends string>(rules: Record<F, (d: D) => string | undefined>, draft: D): FieldErrors<F> {
  const errors: FieldErrors<F> = {};
  for (const field of Object.keys(rules) as F[]) {
    const message = rules[field](draft);
    if (message) errors[field] = message;
  }
  return errors;
}

export const validateHotel = (draft: HotelDraft) => validate(HOTEL_RULES, draft);
export const validateAirline = (draft: AirlineDraft) => validate(AIRLINE_RULES, draft);

/** Multipart body for POST /api/hotels. Only fields the DTO knows; empty optional ones are left out. */
export function buildHotelFormData(draft: HotelDraft): FormData {
  const body = new FormData();
  body.set("name", draft.name.trim());
  body.set("address", draft.address.trim());
  body.set("cityId", draft.city?.id ?? "");
  body.set("checkInTime", draft.checkInTime);
  body.set("checkOutTime", draft.checkOutTime);
  if (draft.starRating) body.set("starRating", draft.starRating);
  if (draft.description.trim()) body.set("description", draft.description.trim());
  for (const amenity of addAmenity(draft.amenities, draft.amenityText)) body.append("amenities", amenity);
  if (draft.askZone && draft.timeZone) body.set("timeZone", draft.timeZone);
  for (const photo of draft.photos) body.append("photos", photo);
  return body;
}

/** Multipart body for POST /api/airlines. The backend refuses unknown fields, so only these four. */
export function buildAirlineFormData(draft: AirlineDraft): FormData {
  const body = new FormData();
  body.set("name", draft.name.trim());
  body.set("code", draft.code.trim().toUpperCase());
  if (draft.description.trim()) body.set("description", draft.description.trim());
  if (draft.logo[0]) body.set("logo", draft.logo[0]);
  return body;
}

/** The parts of lib/api's ApiError this mapping reads. */
export type ApiErrorLike = { status: number; code: string; message: string; details?: unknown };

export type MappedProviderError<F extends string> = {
  fields: FieldErrors<F>;
  /** Shown above the form when no field explains the failure. */
  formError: string | null;
  forbidden: boolean;
};

function firstMessages(details: unknown): Record<string, string> {
  if (!details || typeof details !== "object" || Array.isArray(details)) return {};
  const out: Record<string, string> = {};
  for (const [field, messages] of Object.entries(details)) {
    if (Array.isArray(messages) && typeof messages[0] === "string") out[field] = messages[0];
  }
  return out;
}

const FILE_TOO_LARGE = "One of the files is larger than 5 MB. Remove it and choose a smaller one.";

/** Turns a failed create into messages on the form's own fields, in the form's own words. */
export function mapHotelError(err: ApiErrorLike): MappedProviderError<HotelField> {
  if (err.status === 403) return { fields: {}, formError: null, forbidden: true };
  const server = firstMessages(err.details);
  const fields: FieldErrors<HotelField> = {};
  if (server.name) fields.name = NAME_REQUIRED;
  if (server.address) fields.address = "Enter the street address.";
  if (server.cityId) fields.city = "This city isn't in our list any more. Choose another one.";
  // The city has no time zone on record: the form then asks for one (as M-14 does).
  else if (server.timeZone) fields.timeZone = "We don't know this city's time zone. Choose the hotel's time zone.";
  if (server.checkInTime) fields.checkInTime = "Enter a check-in time, like 14:00.";
  if (server.checkOutTime) fields.checkOutTime = "Enter a check-out time, like 12:00.";
  if (server.starRating) fields.starRating = STARS_INVALID;
  if (server.description) fields.description = server.description;
  if (server.amenities) fields.amenities = "Some amenities couldn't be used. Remove them and add them again.";
  if (err.code === "FILE_TOO_LARGE") fields.photos = FILE_TOO_LARGE;
  else if (server.photos) fields.photos = "Some photos couldn't be used. Choose up to 5 JPG or PNG photos, 5 MB each.";
  const formError = Object.keys(fields).length ? null : err.message;
  return { fields, formError, forbidden: false };
}

export function mapAirlineError(err: ApiErrorLike, code = ""): MappedProviderError<AirlineField> {
  if (err.status === 403) return { fields: {}, formError: null, forbidden: true };
  const server = firstMessages(err.details);
  const fields: FieldErrors<AirlineField> = {};
  if (err.code === "AIRLINE_CODE_TAKEN") fields.code = `Another airline already uses ${code.trim().toUpperCase() || "this code"}. Check the code.`;
  else if (server.code) fields.code = CODE_INVALID;
  if (server.name) fields.name = server.name;
  if (server.description) fields.description = server.description;
  if (err.code === "FILE_TOO_LARGE") fields.logo = FILE_TOO_LARGE;
  else if (server.logo) fields.logo = "This logo couldn't be used. Choose a JPG or PNG image up to 5 MB.";
  const formError = Object.keys(fields).length ? null : err.message;
  return { fields, formError, forbidden: false };
}
