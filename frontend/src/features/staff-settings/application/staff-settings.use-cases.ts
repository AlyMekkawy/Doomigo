import {
  validatePasswordDraft,
  validateProfileDraft,
  type PasswordFormDraft,
  type ProfileFormDraft,
} from "../domain/staff-settings.rules.ts";
import type { StaffProfile } from "../domain/staff-settings.types.ts";
import type {
  StaffPasswordPort,
  StaffProfileReadPort,
  StaffProfileWritePort,
} from "./staff-settings.port.ts";

export function createGetStaffProfileUseCase(port: StaffProfileReadPort) {
  return function getStaffProfile(): Promise<StaffProfile> {
    return port.getMe();
  };
}

export function createUpdateStaffProfileUseCase(port: StaffProfileWritePort) {
  return async function updateStaffProfile(
    initial: StaffProfile,
    draft: ProfileFormDraft,
  ): Promise<{ saved: boolean; profile: StaffProfile }> {
    const { errors, patch } = validateProfileDraft(draft, initial);
    if (Object.values(errors).some(Boolean)) {
      throw new Error("Invalid profile form submission.");
    }
    if (!patch) {
      return { saved: false, profile: initial };
    }
    const profile = await port.updateMe(patch);
    return { saved: true, profile };
  };
}

export function createChangeStaffPasswordUseCase(port: StaffPasswordPort) {
  return async function changeStaffPassword(draft: PasswordFormDraft): Promise<void> {
    const { errors, input } = validatePasswordDraft(draft);
    if (Object.values(errors).some(Boolean) || !input) {
      throw new Error("Invalid password form submission.");
    }
    await port.changePassword(input);
  };
}
