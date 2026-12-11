"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { Wingo } from "@/src/components/brand";
import { ConsumerShell } from "@/src/components/shells";
import { VerifyEmailBanner } from "@/src/components/layouts";
import { ButtonLink } from "@/src/components/ui";
import { staffDestination } from "@/src/config/navigation";
import { initials } from "@/src/lib/auth";
import { useSession, useUnreadCount } from "@/src/lib/session";
import styles from "../(home)/home.module.css";

/**
 * The traveler's header, footer and session handling, shared by the home layout and the consumer layout.
 * `home` comes from which layout renders it, not from the address: a header chosen by the URL can
 * disagree with the server's HTML if the URL changes while the page is still hydrating.
 */
export function ConsumerFrame({ home = false, children }: { home?: boolean; children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, signOut } = useSession();
  const unreadCount = useUnreadCount(Boolean(user));

  // Staff accounts aren't travelers (ACC-04): from / or a traveler's own area they go to /manage.
  const away = user && user.role !== "TRAVELER" ? staffDestination(pathname) : null;
  useEffect(() => {
    if (away) router.replace(away);
  }, [away, router]);

  return (
    <ConsumerShell
      user={user ? { name: user.name, initials: initials(user.name), role: user.role } : user}
      unreadCount={unreadCount}
      onSignOut={async () => {
        await signOut();
        router.replace("/");
      }}
      hero={home ? (
        <div className={styles.hero}>
          <p className="dg-overline">A world of possibilities. One travel buddy.</p>
          <h1>Your next trip,<br />coming together.</h1>
          <p className={styles.intro}>
            Plan your days, find flights and stays, and read stories from other travelers.
          </p>
          {/* Guests sign up first; travelers go straight to their trips (C-11 creates new ones). */}
          <ButtonLink href={user ? "/trips" : "/register"} variant="primary" size="lg">Plan a trip</ButtonLink>
        </div>
      ) : undefined}
      heroArt={home ? <Wingo mood="welcoming" size={320} frame="postcard" priority /> : undefined}
    >
      {user && !user.emailVerified ? <VerifyEmailBanner /> : null}
      {/* While leaving, don't flash a traveler page at staff. */}
      {away ? null : children}
    </ConsumerShell>
  );
}
