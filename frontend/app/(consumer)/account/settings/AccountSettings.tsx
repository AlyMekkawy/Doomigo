"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { EmptyState } from "@/src/components/brand";
import { PageHeader, SettingsLayout, SettingsSectionList, type SettingsNavItem } from "@/src/components/layouts";
import { Alert, ButtonLink } from "@/src/components/ui";
import { refreshSession } from "@/src/lib/session";
import { DeactivateSection } from "./DeactivateSection";
import { PasswordSection } from "./PasswordSection";
import { ProfileSection } from "./ProfileSection";
import { SIGN_IN_AGAIN, type Profile } from "./settings-rules";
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
  // A 423 in any section ended every session, so every section stops (ACC-05).
  const [locked, setLocked] = useState(false);
  const onLocked = useCallback(() => {
    setLocked(true);
    refreshSession(); // /auth/me now answers 401, so the header shows signed out
  }, []);
  const goodbyeRef = useRef<HTMLDivElement>(null);
  const lockRef = useRef<HTMLDivElement>(null);

  // The lock disabled the button that had focus: move focus to the page's alert. Parent effects run
  // after the sections' own, so this wins over the dialog returning focus to its trigger.
  useEffect(() => {
    if (locked) lockRef.current?.focus();
  }, [locked]);

  // The nav marks the section nearest the top of the screen; at the bottom of the page, the last one
  // (a short last section never reaches the band, so a jump to it would leave the one before marked).
  useEffect(() => {
    const els = ids.split(",").map((id) => document.getElementById(id)).filter((el): el is HTMLElement => Boolean(el));
    const seen = new Map<string, boolean>();
    const atBottom = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
    const mark = () => {
      const first = atBottom() ? els.at(-1) : els.find((el) => seen.get(el.id));
      if (first) setActive(first.id);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) seen.set(entry.target.id, entry.isIntersecting);
        mark();
      },
      { rootMargin: "-96px 0px -50% 0px" },
    );
    els.forEach((el) => observer.observe(el));
    window.addEventListener("scroll", mark, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", mark);
    };
  }, [ids, deactivated]);

  // Unsaved profile changes or a typed password: the browser asks before leaving. Not once locked:
  // nothing can be saved, and Sign in must leave without a prompt.
  const unsaved = !locked && (dirty.profile || dirty.password);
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
    refreshSession(); // every session ended: the header shows signed out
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
          actions={<ButtonLink href="/">Go to the home page</ButtonLink>}
        />
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <SettingsLayout
        header={
          <>
            <PageHeader title="Account settings" meta={`Signed in as ${profile.email}`} />
            {/* The section that hit the lock says until when; this says why every button is off. */}
            {locked ? (
              <div ref={lockRef} tabIndex={-1} className={styles.lockAlert}>
                <Alert tone="danger" title="Your account is locked" action={<ButtonLink href={SIGN_IN_AGAIN} size="sm">Sign in</ButtonLink>}>
                  You were signed out, so nothing on this page can be saved. Sign in again to make changes.
                </Alert>
              </div>
            ) : null}
            <nav aria-label="Settings sections" className={styles.phoneSections}>
              <SettingsSectionList sections={sections} />
            </nav>
          </>
        }
        sections={sections}
        activeId={active}
      >
        <ProfileSection profile={profile} locked={locked} onDirtyChange={profileDirty} />
        <PasswordSection locked={locked} onLocked={onLocked} onDirtyChange={passwordDirty} />
        {canDeactivate ? <DeactivateSection locked={locked} onLocked={onLocked} onDeactivated={onDeactivated} /> : null}
      </SettingsLayout>
    </div>
  );
}
