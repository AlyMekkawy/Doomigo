"use client";

import { useEffect, useState, type MouseEvent } from "react";
import { PageHeader, SettingsLayout, type SettingsNavItem } from "@/src/components/layouts";
import type { StaffProfile } from "../domain/staff-settings.types";
import { PasswordSettingsSection } from "./password-settings-section";
import { ProfileSettingsSection } from "./profile-settings-section";
import styles from "./staff-settings-view.module.css";

const SECTIONS: SettingsNavItem[] = [
  { id: "profile", label: "Profile", href: "#profile" },
  { id: "password", label: "Password", href: "#password" },
];

function isSectionId(id: string): id is "profile" | "password" {
  return id === "profile" || id === "password";
}

export type StaffSettingsViewProps = {
  initialProfile: StaffProfile;
};

/** M-09 · Staff profile and password settings (without deactivation). */
export function StaffSettingsView({ initialProfile }: StaffSettingsViewProps) {
  const [activeId, setActiveId] = useState<"profile" | "password">("profile");

  useEffect(() => {
    const syncHash = () => {
      const id = window.location.hash.replace(/^#/, "");
      if (isSectionId(id)) setActiveId(id);
    };
    syncHash();
    window.addEventListener("hashchange", syncHash);
    return () => window.removeEventListener("hashchange", syncHash);
  }, []);

  const handleNavClick = (event: MouseEvent<HTMLDivElement>) => {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>("nav a[href^='#']");
    if (!link) return;
    const id = link.getAttribute("href")?.slice(1) ?? "";
    if (!isSectionId(id)) return;

    event.preventDefault();
    setActiveId(id);
    window.history.replaceState(null, "", `#${id}`);

    const behavior: ScrollBehavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "auto"
      : "smooth";
    if (id === "profile") {
      window.scrollTo({ top: 0, behavior });
    } else {
      document.getElementById(id)?.scrollIntoView({ behavior, block: "start" });
    }
  };

  return (
    <div
      className={styles.settingsRoot}
      onClickCapture={handleNavClick}
      onFocusCapture={(e) => {
        const section = (e.target as HTMLElement).closest("section[id]");
        if (section && isSectionId(section.id)) {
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
