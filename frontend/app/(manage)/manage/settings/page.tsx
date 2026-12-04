import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { NoAccess } from "@/src/components/layouts";
import { createGetStaffProfileUseCase } from "@/src/features/staff-settings/application/staff-settings.use-cases";
import type { StaffProfile } from "@/src/features/staff-settings/domain/staff-settings.types";
import {
  ForbiddenSettingsError,
  UnauthorizedSettingsError,
} from "@/src/features/staff-settings/infrastructure/staff-settings.errors";
import { createStaffProfileReadHttpGateway } from "@/src/features/staff-settings/infrastructure/staff-settings.http-gateway";
import { StaffSettingsView } from "@/src/features/staff-settings/ui/staff-settings-view";
import { serverApi } from "@/src/lib/api.server";
import { requireRole } from "@/src/lib/session.server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Settings | Doomigo",
};

/** M-09 · Staff own-profile and password settings (ACC-08, ACC-09, ACC-11). */
export default async function ManageSettingsPage() {
  const user = await requireRole(
    ["ADMIN", "AIRLINE_MODERATOR", "HOTEL_MODERATOR"],
    "/manage/settings",
  );
  if (!user) {
    return (
      <NoAccess
        description="Only Doomigo staff can access management settings."
        homeHref="/"
      />
    );
  }

  const getStaffProfile = createGetStaffProfileUseCase(
    createStaffProfileReadHttpGateway(serverApi),
  );

  let profile: StaffProfile;
  try {
    profile = await getStaffProfile();
  } catch (err) {
    if (err instanceof UnauthorizedSettingsError) {
      redirect("/sign-in?reason=expired&next=%2Fmanage%2Fsettings");
    }
    if (err instanceof ForbiddenSettingsError) {
      return <NoAccess description={err.message} homeHref="/manage" />;
    }
    throw err;
  }

  return <StaffSettingsView initialProfile={profile} />;
}
