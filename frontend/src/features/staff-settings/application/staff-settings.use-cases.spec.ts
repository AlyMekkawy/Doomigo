import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  ChangePasswordInput,
  StaffProfile,
  UpdateStaffProfileInput,
} from "../domain/staff-settings.types.ts";
import type {
  StaffPasswordPort,
  StaffProfileReadPort,
  StaffProfileWritePort,
} from "./staff-settings.port.ts";
import {
  createChangeStaffPasswordUseCase,
  createGetStaffProfileUseCase,
  createUpdateStaffProfileUseCase,
} from "./staff-settings.use-cases.ts";

const baseProfile: StaffProfile = {
  id: "u1",
  name: "Doomigo Admin",
  email: "admin@example.com",
  role: "ADMIN",
  phone: "+201001234567",
  displayCurrency: "EGP",
};

describe("staff settings use cases", () => {
  it("reads the current profile from StaffProfileReadPort", async () => {
    const port: StaffProfileReadPort = {
      async getMe() {
        return baseProfile;
      },
    };
    const getProfile = createGetStaffProfileUseCase(port);
    assert.deepEqual(await getProfile(), baseProfile);
  });

  it("skips updateMe when no profile fields changed and sends only changed fields otherwise", async () => {
    const patches: UpdateStaffProfileInput[] = [];
    const port: StaffProfileWritePort = {
      async updateMe(input) {
        patches.push(input);
        return { ...baseProfile, ...input };
      },
    };
    const updateProfile = createUpdateStaffProfileUseCase(port);

    const noop = await updateProfile(baseProfile, {
      name: "Doomigo Admin",
      phone: "+201001234567",
      displayCurrency: "EGP",
    });
    assert.equal(noop.saved, false);
    assert.equal(patches.length, 0);

    const updated = await updateProfile(baseProfile, {
      name: "New Name",
      phone: "+201001234567",
      displayCurrency: "USD",
    });
    assert.equal(updated.saved, true);
    assert.deepEqual(patches, [{ name: "New Name", displayCurrency: "USD" }]);
  });

  it("delegates valid password changes to StaffPasswordPort", async () => {
    const sent: ChangePasswordInput[] = [];
    const port: StaffPasswordPort = {
      async changePassword(input) {
        sent.push(input);
      },
    };
    const changePassword = createChangeStaffPasswordUseCase(port);

    await changePassword({
      currentPassword: "OldPassword1",
      newPassword: "NewPassword2",
      confirmPassword: "NewPassword2",
    });
    assert.deepEqual(sent, [
      { currentPassword: "OldPassword1", newPassword: "NewPassword2" },
    ]);
  });
});
