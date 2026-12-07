/** Pure helpers for M-14: the field rules (mirroring the backend DTOs) and the amenity list. */

/** UpdateAirlineDto limits (FLT-01). The hotel DTO sets no length limits. */
export const AIRLINE_NAME_MAX = 100;
export const AIRLINE_DESCRIPTION_MAX = 1000;
/** Backend MAX_IMAGES_PER_ENTITY (GEN-08): photos per hotel. Airlines have one logo. */
export const MAX_HOTEL_PHOTOS = 5;
export const MIN_STARS = 1;
export const MAX_STARS = 5;

export function checkName(value: string, max?: number): string | undefined {
  if (!value.trim()) return "Enter the name travelers see.";
  if (max !== undefined && value.trim().length > max) return `Keep the name to ${max} characters or fewer.`;
  return undefined;
}

/** A 2-character IATA airline code, letters or digits ("MS", "9W"); stored uppercase. */
export function checkCode(value: string): string | undefined {
  if (!value.trim()) return "Enter your 2-character airline code, like MS.";
  return /^[A-Za-z0-9]{2}$/.test(value.trim()) ? undefined : "Use exactly 2 letters or digits, like MS or 9W.";
}

export function checkDescription(value: string, max?: number): string | undefined {
  return max !== undefined && value.trim().length > max ? `Keep the description to ${max.toLocaleString("en")} characters or fewer.` : undefined;
}

export function checkAddress(value: string): string | undefined {
  return value.trim() ? undefined : "Enter the street address.";
}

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

export const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
