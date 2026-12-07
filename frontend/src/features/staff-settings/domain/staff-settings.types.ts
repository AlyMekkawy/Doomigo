export type StaffRole = "ADMIN" | "AIRLINE_MODERATOR" | "HOTEL_MODERATOR";

export type StaffProfile = {
  id: string;
  name: string;
  email: string;
  role: StaffRole;
  phone: string | null;
  displayCurrency: string | null;
};

export type UpdateStaffProfileInput = {
  name?: string;
  phone?: string;
  displayCurrency?: string;
};

export type ChangePasswordInput = {
  currentPassword: string;
  newPassword: string;
};
