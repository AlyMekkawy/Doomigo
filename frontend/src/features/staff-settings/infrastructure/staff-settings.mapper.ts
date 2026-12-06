import type { StaffProfile, StaffRole } from "../domain/staff-settings.types.ts";

export type UserProfileDto = {
  id: string;
  name: string;
  email: string;
  role: StaffRole;
  phone: string | null;
  displayCurrency: string | null;
};

/** Maps GET / PATCH /api/users/me DTO into the StaffProfile domain model. */
export function mapStaffProfileDto(dto: UserProfileDto): StaffProfile {
  return {
    id: dto.id,
    name: dto.name,
    email: dto.email,
    role: dto.role,
    phone: dto.phone ?? null,
    displayCurrency: dto.displayCurrency ?? null,
  };
}
