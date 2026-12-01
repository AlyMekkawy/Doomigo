"use client";

import { useState } from "react";
import { PageHeader, SettingsLayout, type SettingsNavItem } from "@/src/components/layouts";
import type { StaffProfile } from "../domain/staff-settings.types";
import { PasswordSettingsSection } from "./password-settings-section";
import { ProfileSettingsSection } from "./profile-settings-section";

const SECTIONS: SettingsNavItem[] = [
  { id: "profile", label: "Profile", href: "#profile" },
  { id: "password", label: "Password", href: "#password" },
];

export type StaffSettingsViewProps = {
  initialProfile: StaffProfile;
};

/** M-09 · Staff profile and password settings (without deactivation). */
export function StaffSettingsView({ initialProfile }: StaffSettingsViewProps) {
  const [activeId, setActiveId] = useState("profile");

  return (
    <div
      onFocusCapture={(e) => {
        const section = (e.target as HTMLElement).closest("section[id]");
        if (section?.id === "profile" || section?.id === "password") {
          setActiveId(section.id);
        }
      }}
    >
      <SettingsLayout
        header={
          <PageHeader
            density="compact"
            title="Settings"
            meta="Manage your staff profile and sign-in password."
          />
        }
        sections={SECTIONS}
        activeId={activeId}
      >
        <ProfileSettingsSection initialProfile={initialProfile} />
        <PasswordSettingsSection />
      </SettingsLayout>
    </div>
  );
}
