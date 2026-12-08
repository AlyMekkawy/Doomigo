export type PhoneCountry = {
  iso: string;
  name: string;
  dialCode: string;
};

export const DEFAULT_PHONE_COUNTRY = "EG";
export const OTHER_PHONE_COUNTRY = "OTHER";
export const MAX_E164_DIGITS = 15;
export const E164_PHONE_REGEX = /^\+[1-9]\d{1,14}$/;
/** The shortest real numbers (country code + subscriber) have 7 digits; anything less is a fragment. */
export const MIN_E164_DIGITS = 7;
/** Countries whose leading 0 is part of the number in international format (Italian landlines: +39 06…). */
const KEEPS_LEADING_ZERO = new Set(["IT"]);

export const PHONE_COUNTRIES: readonly PhoneCountry[] = [
  { iso: "EG", name: "Egypt", dialCode: "+20" },
  { iso: "AE", name: "United Arab Emirates", dialCode: "+971" },
  { iso: "SA", name: "Saudi Arabia", dialCode: "+966" },
  { iso: "GB", name: "United Kingdom", dialCode: "+44" },
  // One +1 entry: a stored number can't tell the US from Canada, so separate entries reloaded as the first.
  { iso: "US", name: "United States / Canada", dialCode: "+1" },
  { iso: "FR", name: "France", dialCode: "+33" },
  { iso: "DE", name: "Germany", dialCode: "+49" },
  { iso: "JP", name: "Japan", dialCode: "+81" },
  { iso: "AU", name: "Australia", dialCode: "+61" },
  { iso: "BH", name: "Bahrain", dialCode: "+973" },
  { iso: "CH", name: "Switzerland", dialCode: "+41" },
  { iso: "CN", name: "China", dialCode: "+86" },
  { iso: "ES", name: "Spain", dialCode: "+34" },
  { iso: "GR", name: "Greece", dialCode: "+30" },
  { iso: "IN", name: "India", dialCode: "+91" },
  { iso: "IT", name: "Italy", dialCode: "+39" },
  { iso: "JO", name: "Jordan", dialCode: "+962" },
  { iso: "KW", name: "Kuwait", dialCode: "+965" },
  { iso: "LB", name: "Lebanon", dialCode: "+961" },
  { iso: "MA", name: "Morocco", dialCode: "+212" },
  { iso: "NL", name: "Netherlands", dialCode: "+31" },
  { iso: "OM", name: "Oman", dialCode: "+968" },
  { iso: "QA", name: "Qatar", dialCode: "+974" },
  { iso: "SG", name: "Singapore", dialCode: "+65" },
  { iso: "TR", name: "Turkey", dialCode: "+90" },
];

const BY_LONGEST_DIAL = [...PHONE_COUNTRIES].sort(
  (a, b) => b.dialCode.length - a.dialCode.length,
);

/** Splits a stored E.164 phone number into (country ISO, national digits). */
export function splitE164Phone(e164: string | null | undefined): {
  countryIso: string;
  nationalNumber: string;
} {
  const trimmed = e164?.trim() ?? "";
  if (!trimmed) {
    return { countryIso: DEFAULT_PHONE_COUNTRY, nationalNumber: "" };
  }

  const matched = BY_LONGEST_DIAL.find((c) => trimmed.startsWith(c.dialCode));
  if (matched) {
    return {
      countryIso: matched.iso,
      nationalNumber: trimmed.slice(matched.dialCode.length),
    };
  }

  // "Other": the field holds the country code and number without "+", which compose adds back.
  return {
    countryIso: OTHER_PHONE_COUNTRY,
    nationalNumber: trimmed.replace(/^\+/, ""),
  };
}

/** Composes a country selection and national number input into an E.164 string (or "" if empty). */
export function composeE164Phone(countryIso: string, rawLocal: string): string {
  const cleaned = rawLocal.replace(/[\s\-().]/g, "");
  if (!cleaned) return "";

  if (cleaned.startsWith("+")) {
    // "+44 (0) 20 …": the bracketed trunk 0 isn't dialled internationally. Drop it after a known code,
    // so one number has one stored form (Italy keeps its 0).
    const known = BY_LONGEST_DIAL.find((c) => cleaned.startsWith(c.dialCode));
    if (!known || KEEPS_LEADING_ZERO.has(known.iso)) return cleaned;
    return `${known.dialCode}${cleaned.slice(known.dialCode.length).replace(/^0+/, "")}`;
  }

  if (countryIso === OTHER_PHONE_COUNTRY) {
    return `+${cleaned}`;
  }

  const country = PHONE_COUNTRIES.find((c) => c.iso === countryIso);
  if (!country) return `+${cleaned}`;

  const national = KEEPS_LEADING_ZERO.has(country.iso) ? cleaned : cleaned.replace(/^0+/, "");
  return `${country.dialCode}${national}`;
}

/** Maximum national digits allowed for a country under the 15-digit E.164 cap. */
export function maxNationalDigitsForCountry(countryIso: string): number {
  const country = PHONE_COUNTRIES.find((c) => c.iso === countryIso);
  if (!country) return MAX_E164_DIGITS;
  const dialDigits = country.dialCode.length - 1;
  return MAX_E164_DIGITS - dialDigits;
}

/** Counts digits in a composed E.164 string (excluding leading '+'). */
export function e164DigitCount(e164: string): number {
  return e164.replace(/\D/g, "").length;
}
