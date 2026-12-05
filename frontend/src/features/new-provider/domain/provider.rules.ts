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
    amenities: "",
    photos: [],
  };
}

export function emptyAirlineDraft(): AirlineDraft {
  return { name: "", code: "", description: "", logo: [] };
}

/** "WiFi, pool,  wifi" → ["wifi", "pool"]: trimmed, lowercased and de-duplicated like the backend. */
export function parseAmenities(text: string): string[] {
  const items = text
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return [...new Set(items)];
}

export const HOTEL_RULES: Record<HotelField, (d: HotelDraft) => string | undefined> = {
  name: (d) => (d.name.trim() ? undefined : "Enter the hotel's name."),
  address: (d) => (d.address.trim() ? undefined : "Enter the street address."),
  city: (d) => (d.city ? undefined : "Choose the city from the list."),
  checkInTime: (d) => (LOCAL_TIME.test(d.checkInTime) ? undefined : "Enter a check-in time, like 14:00."),
  checkOutTime: (d) => (LOCAL_TIME.test(d.checkOutTime) ? undefined : "Enter a check-out time, like 12:00."),
  starRating: (d) =>
    d.starRating === "" || /^[1-5]$/.test(d.starRating) ? undefined : "Choose a rating from 1 to 5 stars, or Not rated.",
  description: () => undefined,
  amenities: () => undefined,
  photos: (d) => (d.photos.length <= HOTEL_PHOTOS_MAX ? undefined : `Add at most ${HOTEL_PHOTOS_MAX} photos.`),
};

export const AIRLINE_RULES: Record<AirlineField, (d: AirlineDraft) => string | undefined> = {
  name: (d) => {
    const name = d.name.trim();
    if (!name) return "Enter the airline's name.";
    return name.length > AIRLINE_NAME_MAX ? `Keep the name to ${AIRLINE_NAME_MAX} characters or fewer.` : undefined;
  },
  code: (d) =>
    AIRLINE_CODE.test(d.code.trim()) ? undefined : "Enter the 2-character IATA code, letters or digits, like MS.",
  description: (d) =>
    d.description.trim().length > AIRLINE_DESCRIPTION_MAX
      ? `Keep the description to ${AIRLINE_DESCRIPTION_MAX} characters or fewer.`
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
  for (const amenity of parseAmenities(draft.amenities)) body.append("amenities", amenity);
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
  if (server.name) fields.name = "Enter the hotel's name.";
  if (server.address) fields.address = "Enter the street address.";
  if (server.cityId) fields.city = "We don't know this city. Choose one from the list.";
  else if (server.timeZone) fields.city = "We couldn't work out this city's time zone. Choose another city or ask the team to add it.";
  if (server.checkInTime) fields.checkInTime = "Enter a check-in time, like 14:00.";
  if (server.checkOutTime) fields.checkOutTime = "Enter a check-out time, like 12:00.";
  if (server.starRating) fields.starRating = "Choose a rating from 1 to 5 stars, or Not rated.";
  if (server.description) fields.description = server.description;
  if (server.amenities) fields.amenities = "Separate amenities with commas, and leave none blank.";
  if (err.code === "FILE_TOO_LARGE") fields.photos = FILE_TOO_LARGE;
  else if (server.photos) fields.photos = "Some photos couldn't be used. Choose up to 5 JPG or PNG photos, 5 MB each.";
  const formError = Object.keys(fields).length ? null : err.message;
  return { fields, formError, forbidden: false };
}

export function mapAirlineError(err: ApiErrorLike): MappedProviderError<AirlineField> {
  if (err.status === 403) return { fields: {}, formError: null, forbidden: true };
  const server = firstMessages(err.details);
  const fields: FieldErrors<AirlineField> = {};
  if (err.code === "AIRLINE_CODE_TAKEN") fields.code = "Another airline already uses this code. Check the code and try again.";
  else if (server.code) fields.code = "Enter the 2-character IATA code, letters or digits, like MS.";
  if (server.name) fields.name = server.name;
  if (server.description) fields.description = server.description;
  if (err.code === "FILE_TOO_LARGE") fields.logo = FILE_TOO_LARGE;
  else if (server.logo) fields.logo = "This logo couldn't be used. Choose a JPG or PNG image up to 5 MB.";
  const formError = Object.keys(fields).length ? null : err.message;
  return { fields, formError, forbidden: false };
}
