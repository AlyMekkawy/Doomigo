/** M-06 · Admin creates a hotel (HTL-01) or an airline (FLT-01). */
export type ProviderType = "hotel" | "airline";

/** The city chosen in CityPicker (GET /api/cities item). */
export type CityRef = { id: string; name: string; countryCode: string };

export type HotelDraft = {
  name: string;
  address: string;
  city: CityRef | null;
  /** "HH:mm" from a time input. */
  checkInTime: string;
  checkOutTime: string;
  /** "" (not rated) or "1".."5". */
  starRating: string;
  description: string;
  /** Already normalised (see normalizeAmenity), in the order added. */
  amenities: string[];
  /** Typed in the amenity field but not added yet: creating adds it. */
  amenityText: string;
  /** Asked for only when the server can't tell the city's time zone; "" otherwise. */
  askZone: boolean;
  timeZone: string;
  photos: File[];
};

export type AirlineDraft = {
  name: string;
  code: string;
  description: string;
  logo: File[];
};

export type HotelField =
  | "name"
  | "address"
  | "city"
  | "checkInTime"
  | "checkOutTime"
  | "starRating"
  | "description"
  | "amenities"
  | "timeZone"
  | "photos";
export type AirlineField = "name" | "code" | "description" | "logo";

export type FieldErrors<F extends string> = Partial<Record<F, string>>;

export type CreatedHotel = {
  id: string;
  name: string;
  address: string;
  cityId: string;
  countryCode: string;
  starRating: number | null;
  amenities: string[];
  imageCount: number;
  timeZone: string;
  checkInTime: string;
  checkOutTime: string;
};

export type CreatedAirline = {
  id: string;
  name: string;
  code: string;
  description: string | null;
  hasLogo: boolean;
};

export type CreatedProvider =
  | { type: "hotel"; hotel: CreatedHotel }
  | { type: "airline"; airline: CreatedAirline };
