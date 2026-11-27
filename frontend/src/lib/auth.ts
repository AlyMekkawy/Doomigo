/** Mirrors backend business.constants.ts PASSWORD_REGEX: 8+ characters with at least one letter and one digit. */
export const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;
export const PASSWORD_HELP = "At least 8 characters, with a letter and a digit.";

export const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

import type { Role } from "@/src/config/navigation";

/** What login, reset-password (cookie mode) and /auth/me return. */
export type SessionUser = { id: string; name: string; email: string; role: Role; emailVerified: boolean };

/** After a failed submit, focus the first invalid control once React has rendered the errors (09-components). */
export function focusFirstError(form: HTMLFormElement | null) {
  requestAnimationFrame(() => form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
}

/** Where each role lands after signing in (ACC-04). */
export function homeFor(role: Role): string {
  return role === "TRAVELER" ? "/" : "/manage";
}

/**
 * The `?next=` value from the URL, if it is safe to send the user there after sign-in (ACC-10); otherwise null.
 */
export function safeNext(next: string | undefined): string | null {
  // TODO(human): only allow same-site paths so ?next= can't send people to another site.
  void next;
  return null;
}
