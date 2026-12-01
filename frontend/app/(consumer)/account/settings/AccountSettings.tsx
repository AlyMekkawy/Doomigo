"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { EmptyState } from "@/src/components/brand";
import { PageHeader, SettingsLayout, type SettingsNavItem } from "@/src/components/layouts";
import { buttonClassName } from "@/src/components/ui";
import { DeactivateSection } from "./DeactivateSection";
import { PasswordSection } from "./PasswordSection";
import { ProfileSection } from "./ProfileSection";
import type { Profile } from "./settings-rules";
import styles from "./settings.module.css";

/**
 * C-17 · Account settings (A2): Profile, Password and, last, Deactivate account, stacked on one page at
 * every width. The side nav (≥1024) jumps to each section and marks the one in view. Admin accounts
 * can't be deactivated (the API refuses), so they don't see that section.
 */
export function AccountSettings({ profile }: { profile: Profile }) {
  const canDeactivate = profile.role !== "ADMIN";
  const sections: SettingsNavItem[] = [
    { id: "profile", label: "Profile", href: "#profile" },
    { id: "password", label: "Password", href: "#password" },
    ...(canDeactivate ? [{ id: "deactivate", label: "Deactivate account", href: "#deactivate", danger: true }] : []),
  ];
  const ids = sections.map((s) => s.id).join(",");

  const [active, setActive] = useState("profile");
  const [dirty, setDirty] = useState({ profile: false, password: false });
  const [deactivated, setDeactivated] = useState(false);
  const goodbyeRef = useRef<HTMLDivElement>(null);

  // The nav marks the section nearest the top of the screen.
  useEffect(() => {
    const els = ids.split(",").map((id) => document.getElementById(id)).filter((el): el is HTMLElement => Boolean(el));
    const seen = new Map<string, boolean>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) seen.set(entry.target.id, entry.isIntersecting);
        const first = els.find((el) => seen.get(el.id));
        if (first) setActive(first.id);
      },
      { rootMargin: "-96px 0px -50% 0px" },
    );
    els.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [ids, deactivated]);

  // Unsaved profile changes or a typed password: the browser asks before leaving.
  const unsaved = dirty.profile || dirty.password;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const profileDirty = useCallback((value: boolean) => setDirty((d) => (d.profile === value ? d : { ...d, profile: value })), []);
  const passwordDirty = useCallback((value: boolean) => setDirty((d) => (d.password === value ? d : { ...d, password: value })), []);

  function onDeactivated() {
    setDirty({ profile: false, password: false });
    setDeactivated(true);
    requestAnimationFrame(() => goodbyeRef.current?.focus());
  }

  if (deactivated) {
    return (
      <div ref={goodbyeRef} tabIndex={-1} className={styles.goodbye}>
        <EmptyState
          scene="goodbye"
          headingLevel={1}
          title="Your account is deactivated"
          description="You're signed out on every device. Your bookings and payments are kept."
          actions={
            // A full page load on purpose: the header's session (useSession) only resets on a reload.
            // eslint-disable-next-line @next/next/no-html-link-for-pages
            <a href="/" className={buttonClassName({ variant: "secondary" })}>Go to the home page</a>
          }
        />
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <SettingsLayout
        header={<PageHeader title="Account settings" meta={`Signed in as ${profile.email}`} />}
        sections={sections}
        activeId={active}
      >
        <ProfileSection profile={profile} onDirtyChange={profileDirty} />
        <PasswordSection onDirtyChange={passwordDirty} />
        {canDeactivate ? <DeactivateSection onDeactivated={onDeactivated} /> : null}
      </SettingsLayout>
    </div>
  );
}
