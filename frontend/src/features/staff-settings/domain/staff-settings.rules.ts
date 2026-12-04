import {
  E164_PHONE_REGEX,
  MAX_E164_DIGITS,
  MIN_E164_DIGITS,
  e164DigitCount,
} from "../../../lib/phone.ts";
import type {
  ChangePasswordInput,
  StaffProfile,
  UpdateStaffProfileInput,
} from "./staff-settings.types.ts";

export const MAX_STAFF_NAME_LENGTH = 100;
export const MAX_PASSWORD_BYTES = 72;
export const CURRENCY_CODE_REGEX = /^[A-Z]{3}$/;
export const PASSWORD_STRENGTH_REGEX = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;

export type ProfileFormField = "name" | "phone" | "displayCurrency";
export type ProfileFormDraft = Record<ProfileFormField, string>;
export type ProfileFormErrors = Partial<Record<ProfileFormField, string>>;

export type PasswordFormField = "currentPassword" | "newPassword" | "confirmPassword";
export type PasswordFormDraft = Record<PasswordFormField, string>;
export type PasswordFormErrors = Partial<Record<PasswordFormField, string>>;

export function createProfileDraft(profile: StaffProfile): ProfileFormDraft {
  return {
    name: profile.name,
    phone: profile.phone ?? "",
    displayCurrency: profile.displayCurrency ?? "",
  };
}

export function isProfileDirty(initial: StaffProfile, draft: ProfileFormDraft): boolean {
  return (
    draft.name.trim() !== initial.name.trim() ||
    draft.phone.trim() !== (initial.phone ?? "") ||
    draft.displayCurrency.trim().toUpperCase() !== (initial.displayCurrency ?? "")
  );
}

/** Validates profile form fields and builds the minimal PATCH /api/users/me payload (ACC-09). */
export function validateProfileDraft(
  draft: ProfileFormDraft,
  initial: StaffProfile,
): {
  errors: ProfileFormErrors;
  patch?: UpdateStaffProfileInput;
} {
  const errors: ProfileFormErrors = {};
  const patch: UpdateStaffProfileInput = {};

  const name = draft.name.trim();
  if (!name) {
    errors.name = "Enter your full name.";
  } else if (name.length > MAX_STAFF_NAME_LENGTH) {
    errors.name = `Name must be at most ${MAX_STAFF_NAME_LENGTH} characters.`;
  } else if (name !== initial.name.trim()) {
    patch.name = name;
  }

  const phone = draft.phone.trim();
  if (phone) {
    if (e164DigitCount(phone) > MAX_E164_DIGITS) {
      errors.phone = `Phone number can have at most ${MAX_E164_DIGITS} digits including country code.`;
    } else if (e164DigitCount(phone) < MIN_E164_DIGITS) {
      // The backend's regex takes 2 digits, so "+20" (a lone trunk 0 under Egypt) would save.
      errors.phone = "Enter the full phone number after the country code.";
    } else if (!E164_PHONE_REGEX.test(phone)) {
      errors.phone = `Enter a valid phone number (up to ${MAX_E164_DIGITS} digits total).`;
    } else if (phone !== (initial.phone ?? "")) {
      patch.phone = phone;
    }
  } else if (initial.phone) {
    errors.phone = "Enter a valid phone number (saved phone numbers cannot be cleared).";
  }

  const currency = draft.displayCurrency.trim().toUpperCase();
  if (currency) {
    if (!CURRENCY_CODE_REGEX.test(currency)) {
      errors.displayCurrency = "Choose a 3-letter currency code.";
    } else if (currency !== (initial.displayCurrency ?? "")) {
      patch.displayCurrency = currency;
    }
  } else if (initial.displayCurrency) {
    errors.displayCurrency = "Choose a display currency.";
  }

  if (Object.keys(errors).length > 0 || Object.keys(patch).length === 0) {
    return { errors };
  }

  return { errors, patch };
}

/** Validates password change fields against ACC-08 rules. */
export function validatePasswordDraft(draft: PasswordFormDraft): {
  errors: PasswordFormErrors;
  input?: ChangePasswordInput;
} {
  const errors: PasswordFormErrors = {};
  const { currentPassword, newPassword, confirmPassword } = draft;

  if (!currentPassword) {
    errors.currentPassword = "Enter your current password.";
  }

  const byteLength = new TextEncoder().encode(newPassword).length;
  if (!newPassword) {
    errors.newPassword = "Enter a new password.";
  } else if (!PASSWORD_STRENGTH_REGEX.test(newPassword)) {
    errors.newPassword = "Use at least 8 characters, including a letter and a number.";
  } else if (byteLength > MAX_PASSWORD_BYTES) {
    errors.newPassword = `Password must be at most ${MAX_PASSWORD_BYTES} bytes.`;
  } else if (currentPassword && newPassword === currentPassword) {
    errors.newPassword = "Choose a new password that differs from your current one.";
  }

  if (!confirmPassword) {
    errors.confirmPassword = "Confirm your new password.";
  } else if (newPassword && confirmPassword !== newPassword) {
    errors.confirmPassword = "Passwords do not match.";
  }

  if (Object.keys(errors).length > 0) return { errors };

  return {
    errors,
    input: { currentPassword, newPassword },
  };
}
