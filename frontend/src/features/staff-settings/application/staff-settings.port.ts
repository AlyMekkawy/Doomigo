import type {
  ChangePasswordInput,
  StaffProfile,
  UpdateStaffProfileInput,
} from "../domain/staff-settings.types.ts";

/** Narrow read port for fetching the signed-in staff user's profile (ACC-11). */
export interface StaffProfileReadPort {
  getMe(): Promise<StaffProfile>;
}

/** Narrow write port for updating the signed-in staff user's own profile (ACC-09). */
export interface StaffProfileWritePort {
  updateMe(input: UpdateStaffProfileInput): Promise<StaffProfile>;
}

/** Narrow port for changing the signed-in staff user's password (ACC-08). */
export interface StaffPasswordPort {
  changePassword(input: ChangePasswordInput): Promise<void>;
}
