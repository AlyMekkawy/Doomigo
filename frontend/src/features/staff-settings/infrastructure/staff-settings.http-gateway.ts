import type { ApiInit } from "../../../lib/api.ts";
import type {
  StaffPasswordPort,
  StaffProfileReadPort,
  StaffProfileWritePort,
} from "../application/staff-settings.port.ts";
import type {
  ChangePasswordInput,
  StaffProfile,
  UpdateStaffProfileInput,
} from "../domain/staff-settings.types.ts";
import { mapSettingsApiError } from "./staff-settings.errors.ts";
import { mapStaffProfileDto, type UserProfileDto } from "./staff-settings.mapper.ts";

export type HttpRequest = <T = void>(path: string, init?: ApiInit) => Promise<T>;

export function createStaffProfileReadHttpGateway(
  request: HttpRequest,
): StaffProfileReadPort {
  return {
    async getMe(): Promise<StaffProfile> {
      try {
        const dto = await request<UserProfileDto>("/users/me");
        return mapStaffProfileDto(dto);
      } catch (err) {
        throw mapSettingsApiError(err);
      }
    },
  };
}

export function createStaffProfileWriteHttpGateway(
  request: HttpRequest,
): StaffProfileWritePort {
  return {
    async updateMe(input: UpdateStaffProfileInput): Promise<StaffProfile> {
      try {
        const dto = await request<UserProfileDto>("/users/me", {
          method: "PATCH",
          body: input,
        });
        return mapStaffProfileDto(dto);
      } catch (err) {
        throw mapSettingsApiError(err);
      }
    },
  };
}

export function createStaffPasswordHttpGateway(
  request: HttpRequest,
): StaffPasswordPort {
  return {
    async changePassword(input: ChangePasswordInput): Promise<void> {
      try {
        await request<void>("/auth/change-password", {
          method: "PATCH",
          body: input,
        });
      } catch (err) {
        throw mapSettingsApiError(err);
      }
    },
  };
}
