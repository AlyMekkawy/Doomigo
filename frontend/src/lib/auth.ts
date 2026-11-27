/** Mirrors backend business.constants.ts PASSWORD_REGEX: 8+ characters with at least one letter and one digit. */
export const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;
export const PASSWORD_HELP = "At least 8 characters, with a letter and a digit.";

export const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

import type { Role } from "@/src/config/navigation";

/** What login, reset-password (cookie mode) and /auth/me return. `provider`: a moderator's hotel or airline (G-3). */
export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  emailVerified: boolean;
  provider: { type: "HOTEL" | "AIRLINE"; id: string } | null;
};

/** After a failed submit, focus the first invalid control once React has rendered the errors (09-components). */
export function focusFirstError(form: HTMLFormElement | null) {
  requestAnimationFrame(() => form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
}

/** Avatar initials for the shells: "Aly Moataz Elmekawy" → "AM". */
export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
}

/** Where each role lands after signing in (ACC-04). */
export function homeFor(role: Role): string {
  return role === "TRAVELER" ? "/" : "/manage";
}

/**
 * The `?next=` value from the URL, if it is safe to send the user there after sign-in (ACC-10); otherwise null.
 */
export function safeNext(next: string | undefined): string | null {
  // Must start with exactly one "/": "//evil.com" and "/\evil.com" are other sites to a browser.
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return null;
  // Resolve against a dummy origin: anything that escapes it (odd encodings) is rejected.
  const url = new URL(next, "http://doomigo.local");
  if (url.origin !== "http://doomigo.local" || url.pathname.startsWith("/sign-in")) return null;
  return url.pathname + url.search + url.hash;
}
