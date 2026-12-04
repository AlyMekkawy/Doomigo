import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AccountLockedSettingsError,
  settingsErrorMessage,
  StaffSettingsError,
  UnauthorizedSettingsError,
  ValidationSettingsError,
} from "./staff-settings.errors.ts";
import {
  createStaffPasswordHttpGateway,
  createStaffProfileReadHttpGateway,
  createStaffProfileWriteHttpGateway,
} from "./staff-settings.http-gateway.ts";

describe("settingsErrorMessage", () => {
  const fallback = "We couldn't save your profile. Please try again.";
  it("never shows the server's own text", () => {
    assert.equal(settingsErrorMessage(new StaffSettingsError("INTERNAL_ERROR", "boom"), fallback), fallback);
    assert.equal(
      settingsErrorMessage(new ValidationSettingsError("Invalid", {}), fallback),
      "We couldn't save these changes. Check each field and try again.",
    );
    assert.equal(
      settingsErrorMessage(new ValidationSettingsError("Invalid", { name: "Name is required" }), fallback),
      "Check the highlighted fields and try again.",
    );
  });
});

function fakeApiError(status: number, code: string, message: string, details?: unknown) {
  return Object.assign(new Error(message), { status, code, details });
}

const sampleDto = {
  id: "u1",
  name: "Doomigo Admin",
  email: "admin@example.com",
  role: "ADMIN" as const,
  phone: "+201001234567",
  displayCurrency: "EGP",
};

describe("staff settings HTTP gateways", () => {
  it("calls GET /users/me and PATCH /users/me", async () => {
    const calls: Array<{ path: string; method?: string; body?: unknown }> = [];
    const req = async <T,>(path: string, init?: { method?: string; body?: unknown }) => {
      calls.push({ path, method: init?.method, body: init?.body });
      return sampleDto as T;
    };

    const readGw = createStaffProfileReadHttpGateway(req);
    const writeGw = createStaffProfileWriteHttpGateway(req);

    const me = await readGw.getMe();
    await writeGw.updateMe({ name: "Updated Name" });

    assert.equal(me.email, "admin@example.com");
    assert.deepEqual(calls, [
      { path: "/users/me", method: undefined, body: undefined },
      { path: "/users/me", method: "PATCH", body: { name: "Updated Name" } },
    ]);
  });

  it("calls PATCH /auth/change-password and maps 423/400/401 errors", async () => {
    let calledPath = "";
    const okGw = createStaffPasswordHttpGateway(async (path) => {
      calledPath = path;
      return undefined as never;
    });
    await okGw.changePassword({ currentPassword: "Old1", newPassword: "NewPassword2" });
    assert.equal(calledPath, "/auth/change-password");

    const lockedGw = createStaffPasswordHttpGateway(async () => {
      throw fakeApiError(423, "ACCOUNT_LOCKED", "Locked", { lockedUntil: "2026-12-05T14:30:00.000Z" });
    });
    await assert.rejects(
      () => lockedGw.changePassword({ currentPassword: "x", newPassword: "NewPassword2" }),
      (err) => err instanceof AccountLockedSettingsError && err.lockedUntil === "2026-12-05T14:30:00.000Z",
    );

    const validationGw = createStaffPasswordHttpGateway(async () => {
      throw fakeApiError(400, "VALIDATION_FAILED", "Wrong password", {
        currentPassword: ["Current password is incorrect"],
      });
    });
    await assert.rejects(
      () => validationGw.changePassword({ currentPassword: "x", newPassword: "NewPassword2" }),
      (err: unknown) =>
        err instanceof ValidationSettingsError &&
        err.fieldErrors.currentPassword === "Current password is incorrect",
    );

    const unauthGw = createStaffProfileReadHttpGateway(async () => {
      throw fakeApiError(401, "SESSION_EXPIRED", "Expired");
    });
    await assert.rejects(() => unauthGw.getMe(), UnauthorizedSettingsError);
  });
});
