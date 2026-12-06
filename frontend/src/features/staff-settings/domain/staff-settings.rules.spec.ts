import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createProfileDraft,
  isProfileDirty,
  validatePasswordDraft,
  validateProfileDraft,
} from "./staff-settings.rules.ts";
import type { StaffProfile } from "./staff-settings.types.ts";

const sampleProfile: StaffProfile = {
  id: "u1",
  name: "Adam Airline",
  email: "airline.mod@doomigo.test",
  role: "AIRLINE_MODERATOR",
  phone: null,
  displayCurrency: "USD",
};

describe("profile rules", () => {
  it("tracks dirty state and omits unchanged fields from PATCH payload", () => {
    const draft = createProfileDraft(sampleProfile);
    assert.equal(isProfileDirty(sampleProfile, draft), false);
    assert.deepEqual(validateProfileDraft(draft, sampleProfile), { errors: {} });

    const edited = { ...draft, phone: " +201001234567 " };
    assert.equal(isProfileDirty(sampleProfile, edited), true);
    assert.deepEqual(validateProfileDraft(edited, sampleProfile), {
      errors: {},
      patch: { phone: "+201001234567" },
    });
  });

  it("rejects a phone that is only a country code", () => {
    const res = validateProfileDraft({ name: "Adam Airline", phone: "+20", displayCurrency: "USD" }, sampleProfile);
    assert.ok(res.errors.phone);
    assert.equal(res.patch, undefined);
  });

  it("compares names trimmed, the same way the dirty check does", () => {
    const spaced: StaffProfile = { ...sampleProfile, name: "Adam Airline " };
    const draft = createProfileDraft(spaced);
    assert.equal(isProfileDirty(spaced, draft), false);
    assert.equal(validateProfileDraft(draft, spaced).patch, undefined);
  });

  it("rejects empty name, invalid E.164 phone, and clearing a saved phone/currency", () => {
    const withPhone: StaffProfile = { ...sampleProfile, phone: "+201001234567" };
    const res = validateProfileDraft(
      { name: " ", phone: "", displayCurrency: "" },
      withPhone,
    );
    assert.ok(res.errors.name);
    assert.ok(res.errors.phone);
    assert.ok(res.errors.displayCurrency);
    assert.equal(res.patch, undefined);

    const badPhone = validateProfileDraft(
      { name: "Adam", phone: "01001234567", displayCurrency: "EGP" },
      sampleProfile,
    );
    assert.ok(badPhone.errors.phone);
  });
});

describe("password change rules", () => {
  it("rejects weak, matching, or mismatched passwords", () => {
    const weak = validatePasswordDraft({
      currentPassword: "oldPassword1",
      newPassword: "short",
      confirmPassword: "short",
    });
    assert.ok(weak.errors.newPassword);

    const same = validatePasswordDraft({
      currentPassword: "Password123",
      newPassword: "Password123",
      confirmPassword: "Password123",
    });
    assert.ok(same.errors.newPassword);

    const mismatch = validatePasswordDraft({
      currentPassword: "Password123",
      newPassword: "NewPassword1",
      confirmPassword: "NewPassword2",
    });
    assert.ok(mismatch.errors.confirmPassword);
  });

  it("accepts valid password change inputs", () => {
    const ok = validatePasswordDraft({
      currentPassword: "Password123",
      newPassword: "BrandNew42",
      confirmPassword: "BrandNew42",
    });
    assert.deepEqual(ok.errors, {});
    assert.deepEqual(ok.input, {
      currentPassword: "Password123",
      newPassword: "BrandNew42",
    });
  });
});
