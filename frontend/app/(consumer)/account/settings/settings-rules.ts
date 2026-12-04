// C-17 · Account settings: the field rules, shared by the three forms. Pure. The rules mirror the
// backend DTOs (UpdateUserProfileDto, ChangePasswordDto, DeactivateAccountDto); the messages say what
// to do (01-brand-voice), and backend messages are mapped to them.
import type { Role } from "@/src/config/navigation";

/** GET /api/users/me and PATCH /api/users/me. Unset optional values are null. */
export type Profile = {
  id: string;
  name: string;
  email: string;
  role: Role;
  phone: string | null;
  displayCurrency: string | null;
};

/** Backend bounds: MAX_USER_NAME_LENGTH, MAX_PASSWORD_BYTES, E164_PHONE_REGEX. */
export const MAX_NAME = 100;
const MAX_PASSWORD_BYTES = 72;
const E164 = /^\+[1-9]\d{1,14}$/;

export const PHONE_EXAMPLE = "+201001234567";

/** Spaces, hyphens, dots and brackets people type in phone numbers, removed before the E.164 check. */
export const normalizePhone = (value: string) => value.replace(/[\s\-.()]/g, "");

const utf8Bytes = (value: string) => new TextEncoder().encode(value).length;

// ---------- Profile ----------

export function checkName(value: string): string | null {
  const name = value.trim();
  if (!name) return "Enter your name";
  if (name.length > MAX_NAME) return `Use ${MAX_NAME} characters or fewer`;
  return null;
}

/** `saved`: the phone on the account. Once saved, it can be changed but not removed (the API rejects empty). */
export function checkPhone(value: string, saved: string | null): string | null {
  const phone = normalizePhone(value);
  if (!phone) return saved ? "Your phone number can't be removed yet. Enter a new number instead." : null;
  return E164.test(phone) ? null : `Enter the number with its country code, like ${PHONE_EXAMPLE}`;
}

/** PATCH /users/me details keys → the field's message. */
export function profileMessage(field: string, backend: string): string {
  if (field === "name") {
    if (/at most/i.test(backend)) return `Use ${MAX_NAME} characters or fewer`;
    if (/required/i.test(backend)) return "Enter your name";
    return backend; // any other rule: its own words, never "Enter your name" under a filled field
  }
  if (field === "phone") return `Enter the number with its country code, like ${PHONE_EXAMPLE}`;
  if (field === "displayCurrency") return "Choose a currency from the list";
  return backend;
}

// ---------- Passwords ----------

/** The same wording as the reset-password page (A-05) for the shared rule. */
export function checkNewPassword(value: string, current: string, rule: RegExp): string | null {
  if (!value) return "Enter a new password";
  if (!rule.test(value)) return "Use at least 8 characters, with a letter and a digit.";
  if (utf8Bytes(value) > MAX_PASSWORD_BYTES) return "Use a shorter password";
  if (current && value === current) return "Choose a password different from your current one";
  return null;
}

export const checkConfirm = (value: string, newPassword: string) => (value === newPassword ? null : "Enter the same password again.");

export const checkCurrentPassword = (value: string) => (value ? null : "Enter your current password");

/** PATCH /auth/change-password and DELETE /users/me details keys → the field's message. */
export function passwordMessage(field: string, backend: string): string {
  if (field === "currentPassword" || field === "password") {
    return /incorrect/i.test(backend) ? "That's not your current password. Check it and try again." : "Enter your current password";
  }
  if (field === "newPassword") {
    if (/different/i.test(backend)) return "Choose a password different from your current one";
    if (/bytes/i.test(backend)) return "Use a shorter password";
    if (/required/i.test(backend)) return "Enter a new password";
    return "Use at least 8 characters, with a letter and a digit.";
  }
  return backend;
}

/** After a lock, every session has ended: sign in again and come back here. */
export const SIGN_IN_AGAIN = "/sign-in?next=%2Faccount%2Fsettings";

/** 423 ACCOUNT_LOCKED: every session ended. The same time format as the sign-in page. */
export function lockedMessage(lockedUntil: unknown): string {
  const until = typeof lockedUntil === "string" ? new Date(lockedUntil) : null;
  const time = until && !Number.isNaN(until.getTime()) ? until.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : null;
  return `Too many wrong passwords, so your account is locked and we signed you out. ${time ? `Try again after ${time}.` : "Try again in 15 minutes."}`;
}

// ---------- Deactivation ----------

/**
 * 409 ACCOUNT_HAS_UPCOMING_BOOKINGS details { flightBookings, hotelReservations } → "1 flight and
 * 2 hotel stays are still to come." (kinds with 0 left out), or null without usable counts.
 */
export function upcomingSummary(details: unknown): string | null {
  const counts = (details ?? {}) as { flightBookings?: unknown; hotelReservations?: unknown };
  const flights = typeof counts.flightBookings === "number" ? counts.flightBookings : 0;
  const stays = typeof counts.hotelReservations === "number" ? counts.hotelReservations : 0;
  const parts = [
    flights ? `${flights} ${flights === 1 ? "flight" : "flights"}` : null,
    stays ? `${stays} ${stays === 1 ? "hotel stay" : "hotel stays"}` : null,
  ].filter(Boolean);
  if (!parts.length) return null;
  return `${parts.join(" and ")} ${flights + stays === 1 ? "is" : "are"} still to come.`;
}
