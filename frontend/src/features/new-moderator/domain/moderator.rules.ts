import { EMAIL_SHAPE, PASSWORD_RULE } from "../../../lib/auth.ts";
import type {
  ModeratorDraft,
  ModeratorErrors,
  ModeratorField,
  ModeratorRole,
  ProviderKind,
} from "./moderator.types.ts";

/** Mirrors MAX_USER_NAME_LENGTH and the password's 72-byte bcrypt limit in the backend. */
export const MAX_NAME_LENGTH = 100;
export const MAX_PASSWORD_BYTES = 72;
export const PROVIDER_SEARCH_LIMIT = 100;

export const ROLE_LABELS: Record<ModeratorRole, string> = {
  HOTEL_MODERATOR: "Hotel moderator",
  AIRLINE_MODERATOR: "Airline moderator",
};
export const PROVIDER_LABELS: Record<ProviderKind, string> = { hotel: "Hotel", airline: "Airline" };

export function providerTypeFor(role: ModeratorRole): ProviderKind {
  return role === "AIRLINE_MODERATOR" ? "airline" : "hotel";
}

export function emptyModeratorDraft(role: ModeratorRole = "HOTEL_MODERATOR"): ModeratorDraft {
  return { role, provider: null, name: "", email: "", temporaryPassword: "" };
}

const bytes = (text: string) => new TextEncoder().encode(text).length;

export const MODERATOR_RULES: Record<ModeratorField, (d: ModeratorDraft) => string | undefined> = {
  role: () => undefined,
  provider: (d) => {
    const kind = providerTypeFor(d.role);
    if (!d.provider) return `Choose the ${kind} this moderator will manage.`;
    return d.provider.type === kind ? undefined : `Choose ${kind === "hotel" ? "a hotel" : "an airline"}.`;
  },
  name: (d) => {
    const name = d.name.trim();
    if (!name) return "Enter the moderator's full name.";
    return name.length > MAX_NAME_LENGTH ? `Keep the name to ${MAX_NAME_LENGTH} characters or fewer.` : undefined;
  },
  email: (d) => (EMAIL_SHAPE.test(d.email.trim()) ? undefined : "Enter an email address like name@example.com."),
  temporaryPassword: (d) => {
    if (!PASSWORD_RULE.test(d.temporaryPassword)) return "Use at least 8 characters, with a letter and a digit.";
    return bytes(d.temporaryPassword) > MAX_PASSWORD_BYTES ? "Use a shorter password." : undefined;
  },
};

export function validateModerator(draft: ModeratorDraft): ModeratorErrors {
  const errors: ModeratorErrors = {};
  for (const field of Object.keys(MODERATOR_RULES) as ModeratorField[]) {
    const message = MODERATOR_RULES[field](draft);
    if (message) errors[field] = message;
  }
  return errors;
}

/** Exactly the five CreateModeratorDto fields; the backend refuses any other. */
export function buildModeratorBody(draft: ModeratorDraft) {
  return {
    name: draft.name.trim(),
    email: draft.email.trim(),
    role: draft.role,
    providerId: draft.provider?.id ?? "",
    temporaryPassword: draft.temporaryPassword,
  };
}

/** No look-alikes (0/O, 1/l/I), so the password survives being read out or retyped. */
const LETTERS = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGITS = "23456789";
const ALPHABET = LETTERS + DIGITS;

export type RandomSource = (count: number) => Uint32Array;
const cryptoRandom: RandomSource = (count) => crypto.getRandomValues(new Uint32Array(count));

/** A 12-character temporary password that always passes PASSWORD_RULE. */
export function generateTemporaryPassword(random: RandomSource = cryptoRandom, length = 12): string {
  const values = random(length + 2);
  const chars = Array.from({ length }, (_, i) => ALPHABET[values[i] % ALPHABET.length]);
  // Guarantee a letter and a digit in random positions.
  const letterAt = values[length] % length;
  const digitAt = (letterAt + 1 + (values[length + 1] % (length - 1))) % length;
  if (!/[A-Za-z]/.test(chars.join(""))) chars[letterAt] = LETTERS[values[0] % LETTERS.length];
  if (!/\d/.test(chars.join(""))) chars[digitAt] = DIGITS[values[1] % DIGITS.length];
  return chars.join("");
}

export type ApiErrorLike = { status: number; code: string; message: string; details?: unknown };
export type MappedModeratorError = { fields: ModeratorErrors; formError: string | null; forbidden: boolean };

function firstMessages(details: unknown): Record<string, string> {
  if (!details || typeof details !== "object" || Array.isArray(details)) return {};
  const out: Record<string, string> = {};
  for (const [field, messages] of Object.entries(details)) {
    if (Array.isArray(messages) && typeof messages[0] === "string") out[field] = messages[0];
  }
  return out;
}

/** Turns a failed create into messages on the form's own fields. */
export function mapModeratorError(err: ApiErrorLike, role: ModeratorRole): MappedModeratorError {
  if (err.status === 403) return { fields: {}, formError: null, forbidden: true };
  const server = firstMessages(err.details);
  const fields: ModeratorErrors = {};
  if (err.code === "EMAIL_TAKEN") fields.email = "This email already has an account. Use another one.";
  else if (server.email) fields.email = "Enter an email address like name@example.com.";
  if (server.providerId) {
    const kind = providerTypeFor(role);
    // The backend says the same for a missing, inactive or malformed provider.
    fields.provider = `This ${kind} can't be used. Choose another ${kind}.`;
  }
  if (server.name) fields.name = server.name;
  if (server.temporaryPassword) fields.temporaryPassword = "Use at least 8 characters, with a letter and a digit.";
  if (server.role) fields.role = "Choose hotel moderator or airline moderator.";
  return { fields, formError: Object.keys(fields).length ? null : err.message, forbidden: false };
}
